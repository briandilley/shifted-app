import { useEffect, useState } from 'react'
import type { AgentSetup, AgentsState, AttachRule, ShiftedState } from '../../shared/api'
import { AGENT_ACTION_NAMES, AGENTS } from '../strings'
import { accountTitle } from './account-display'
import Avatar from './Avatar'
import controls from './controls.module.css'
import styles from './SettingsScreen.module.css'

/** The state of the MCP server, or `null` until the main process sends it. */
function useAgents(): AgentsState | null {
  const [agents, setAgents] = useState<AgentsState | null>(null)
  useEffect(() => {
    let active = true
    const stop = window.shifted.onAgentsChanged((next) => {
      if (active) setAgents(next)
    })
    window.shifted
      .getAgents()
      .then((initial) => {
        if (active) setAgents(initial)
      })
      .catch((error: unknown) => {
        console.error('Shifted could not read the state of the MCP server:', error)
      })
    return () => {
      active = false
      stop()
    }
  }, [])
  return agents
}

/** The buttons that copy the setup for an agent, and the one that makes a new token. */
function ConnectField({ running }: { running: boolean }): React.JSX.Element {
  const [status, setStatus] = useState('')
  const copy = (setup: AgentSetup): void => {
    window.shifted.copyAgentSetup(setup)
    setStatus(AGENTS.copied)
  }
  return (
    <section className={styles.field} aria-labelledby="agents-connect">
      <h2 id="agents-connect" className={styles.label}>
        {AGENTS.connect}
      </h2>
      <div className={styles.row}>
        <button
          type="button"
          className={controls.secondaryButton}
          disabled={!running}
          onClick={() => copy('helper')}
        >
          {AGENTS.copyHelper}
        </button>
        <button
          type="button"
          className={controls.secondaryButton}
          disabled={!running}
          onClick={() => copy('http')}
        >
          {AGENTS.copyHttp}
        </button>
        <button
          type="button"
          className={controls.secondaryButton}
          onClick={() => {
            window.shifted.renewAgentToken()
            setStatus(AGENTS.tokenRenewed)
          }}
        >
          {AGENTS.renewToken}
        </button>
      </div>
      <p className={styles.note} role="status">
        {status}
      </p>
      <p className={styles.note}>{AGENTS.connectNote}</p>
    </section>
  )
}

/** The answers of "Always allow", each with a button that forgets it. */
function AttachRulesField({ rules }: { rules: AttachRule[] }): React.JSX.Element {
  return (
    <section className={styles.field} aria-labelledby="agents-files">
      <h2 id="agents-files" className={styles.label}>
        {AGENTS.files}
      </h2>
      {rules.length === 0 ? (
        <p className={styles.note}>{AGENTS.noFiles}</p>
      ) : (
        <ul className={styles.agentList}>
          {rules.map((rule) => (
            <li key={`${rule.kind} ${rule.path}`} className={styles.agentRow}>
              <span className={styles.agentText}>
                {rule.kind === 'folder' ? AGENTS.folder(rule.path) : rule.path}
              </span>
              <button
                type="button"
                className={controls.secondaryButton}
                aria-label={AGENTS.removeRule(rule.path)}
                onClick={() => window.shifted.removeAttachRule(rule)}
              >
                {AGENTS.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.note}>{AGENTS.filesNote}</p>
    </section>
  )
}

function ActivityField({ activity }: { activity: AgentsState['activity'] }): React.JSX.Element {
  return (
    <section className={styles.field} aria-labelledby="agents-activity">
      <h2 id="agents-activity" className={styles.label}>
        {AGENTS.activity}
      </h2>
      {activity.length === 0 ? (
        <p className={styles.note}>{AGENTS.noActivity}</p>
      ) : (
        <ol className={styles.agentList} data-agent-activity>
          {activity.map((entry, index) => (
            <li key={`${activity.length - index} ${entry.at}`} className={styles.agentRow}>
              <span className={styles.agentText}>
                {entry.agent}: {AGENT_ACTION_NAMES[entry.action]}
                {entry.accountName && ` (${entry.accountName})`}
              </span>
              <time className={styles.note} dateTime={new Date(entry.at).toISOString()}>
                {new Date(entry.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </time>
            </li>
          ))}
        </ol>
      )}
      <p className={styles.note}>{AGENTS.activityNote}</p>
    </section>
  )
}

/** The Agents page: the MCP server, agent access, the allowed files, and the activity. */
function AgentsPage({ state }: { state: ShiftedState }): React.JSX.Element {
  const agents = useAgents()
  return (
    <section className={styles.page} aria-labelledby="page-title">
      <h1 id="page-title" className={styles.title}>
        {AGENTS.title}
      </h1>
      {agents && (
        <>
          <div className={styles.field}>
            <label className={styles.switch}>
              <input
                type="checkbox"
                role="switch"
                className={controls.toggle}
                checked={agents.enabled}
                onChange={(event) => window.shifted.setAgentServer(event.target.checked)}
              />
              {AGENTS.server}
            </label>
            {agents.problem && <p role="alert">{agents.problem}</p>}
            <p className={styles.note}>{AGENTS.serverNote}</p>
            <p className={styles.note}>{AGENTS.privacyNote}</p>
          </div>
          <section className={styles.field} aria-labelledby="agents-access">
            <h2 id="agents-access" className={styles.label}>
              {AGENTS.access}
            </h2>
            {state.accounts.length === 0 && <p className={styles.note}>{AGENTS.noAccounts}</p>}
            {state.accounts.map((account) => (
              <label key={account.id} className={styles.switch}>
                <input
                  type="checkbox"
                  role="switch"
                  className={controls.toggle}
                  checked={account.agentAccess}
                  onChange={(event) =>
                    window.shifted.setAgentAccess(account.id, event.target.checked)
                  }
                />
                <Avatar account={account} size={24} />
                <span className={styles.entryName}>{accountTitle(account)}</span>
              </label>
            ))}
            <p className={styles.note}>{AGENTS.accessNote}</p>
          </section>
          <ConnectField running={agents.running} />
          <AttachRulesField rules={agents.attachRules} />
          <ActivityField activity={agents.activity} />
        </>
      )}
    </section>
  )
}

export default AgentsPage
