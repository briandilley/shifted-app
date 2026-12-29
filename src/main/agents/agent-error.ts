/** An error whose text goes to the connected agent. It never has mail or a path in it. */
export class AgentError extends Error {}

export const SIGNED_OUT_MESSAGE =
  'Google signed this account out. The person must sign in again in Shifted.'
