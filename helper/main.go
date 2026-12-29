// The helper program of Shifted: an MCP server over stdio for agents that cannot use HTTP.
//
// It has no tools of its own. It passes each message to the MCP server of the running
// Shifted, with the port and the token of agents.json, and passes the answer back. It
// never starts Shifted.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const notRunning = "Shifted is not running, or its MCP server is off. Start Shifted, and turn on the MCP server in Settings, Agents."

type config struct {
	Enabled bool   `json:"enabled"`
	Port    int    `json:"port"`
	Token   string `json:"token"`
}

type message struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
}

type bridge struct {
	folder string
	client *http.Client

	// The session of the MCP server. A restart of Shifted ends it.
	session    sync.Mutex
	sessionID  string
	version    string
	initialize []byte

	output sync.Mutex
}

var errSessionEnded = errors.New("the session ended")

func dataFolder() (string, error) {
	if folder := os.Getenv("SHIFTED_USER_DATA_DIR"); folder != "" {
		return folder, nil
	}
	base, err := os.UserConfigDir()
	return filepath.Join(base, "Shifted"), err
}

// post sends one message, and returns the answer and the session ID that came with it.
func (b *bridge) post(body []byte, sessionID, version string) ([]byte, string, error) {
	data, err := os.ReadFile(filepath.Join(b.folder, "agents.json"))
	if err != nil {
		return nil, "", errors.New(notRunning)
	}
	var c config
	if json.Unmarshal(data, &c) != nil || !c.Enabled || c.Port == 0 {
		return nil, "", errors.New(notRunning)
	}
	request, err := http.NewRequest("POST", fmt.Sprintf("http://127.0.0.1:%d/mcp", c.Port), bytes.NewReader(body))
	if err != nil {
		return nil, "", err
	}
	request.Header.Set("Authorization", "Bearer "+c.Token)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json, text/event-stream")
	if sessionID != "" {
		request.Header.Set("Mcp-Session-Id", sessionID)
	}
	if version != "" {
		request.Header.Set("Mcp-Protocol-Version", version)
	}
	response, err := b.client.Do(request)
	if err != nil {
		return nil, "", errors.New(notRunning)
	}
	defer response.Body.Close()
	answer, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, "", err
	}
	if response.StatusCode == http.StatusNotFound && sessionID != "" {
		return nil, "", errSessionEnded
	}
	if response.StatusCode >= 300 {
		return nil, "", fmt.Errorf("Shifted answered with HTTP %d", response.StatusCode)
	}
	return answer, response.Header.Get("Mcp-Session-Id"), nil
}

// start opens a session with the "initialize" message of the agent.
func (b *bridge) start() ([]byte, error) {
	answer, sessionID, err := b.post(b.initialize, "", "")
	if err != nil {
		return nil, err
	}
	var result struct {
		Result struct {
			ProtocolVersion string `json:"protocolVersion"`
		} `json:"result"`
	}
	_ = json.Unmarshal(answer, &result)
	b.sessionID, b.version = sessionID, result.Result.ProtocolVersion
	return answer, nil
}

// restart opens a new session after Shifted restarted, unless another message did it.
func (b *bridge) restart(old string) error {
	b.session.Lock()
	defer b.session.Unlock()
	if b.sessionID != old || b.initialize == nil {
		return nil
	}
	if _, err := b.start(); err != nil {
		return err
	}
	_, _, err := b.post([]byte(`{"jsonrpc":"2.0","method":"notifications/initialized"}`), b.sessionID, b.version)
	return err
}

func (b *bridge) send(line []byte, m message) ([]byte, error) {
	if m.Method == "initialize" {
		b.session.Lock()
		defer b.session.Unlock()
		b.initialize = line
		return b.start()
	}
	for attempt := 0; ; attempt++ {
		b.session.Lock()
		sessionID, version := b.sessionID, b.version
		b.session.Unlock()
		answer, _, err := b.post(line, sessionID, version)
		if !errors.Is(err, errSessionEnded) || attempt > 0 {
			return answer, err
		}
		if err := b.restart(sessionID); err != nil {
			return nil, err
		}
	}
}

func (b *bridge) handle(line []byte, m message) {
	answer, err := b.send(line, m)
	if err != nil {
		// A notification has no ID, and gets no answer.
		if len(m.ID) == 0 {
			return
		}
		answer, _ = json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      m.ID,
			"error":   map[string]any{"code": -32000, "message": err.Error()},
		})
	}
	// One message is one line.
	var compact bytes.Buffer
	if json.Compact(&compact, answer) != nil || compact.Len() == 0 {
		return
	}
	compact.WriteByte('\n')
	b.output.Lock()
	defer b.output.Unlock()
	_, _ = os.Stdout.Write(compact.Bytes())
}

func main() {
	folder, err := dataFolder()
	if err != nil {
		fmt.Fprintln(os.Stderr, "shifted-mcp:", err)
		os.Exit(1)
	}
	// No proxy: the token must never leave this computer.
	b := &bridge{folder: folder, client: &http.Client{
		Timeout:   5 * time.Minute,
		Transport: &http.Transport{Proxy: nil},
	}}
	var running sync.WaitGroup
	input := bufio.NewReader(os.Stdin)
	for {
		line, err := input.ReadBytes('\n')
		if line = bytes.TrimSpace(line); len(line) > 0 {
			var m message
			if json.Unmarshal(line, &m) != nil {
				fmt.Fprintln(os.Stderr, "shifted-mcp: a line is not a JSON message")
			} else if m.Method == "initialize" || len(m.ID) == 0 {
				// The order matters for these.
				b.handle(line, m)
			} else {
				running.Add(1)
				go func() {
					defer running.Done()
					b.handle(line, m)
				}()
			}
		}
		if err != nil {
			break
		}
	}
	running.Wait()
}
