export function browserEnvironment(env, hostEnv) {
  return {
    ...env,
    AGENT_BROWSER_ARGS: hostEnv.E2E_BROWSER_NO_SANDBOX === '1'
      ? '--disable-dev-shm-usage,--no-sandbox'
      : '--disable-dev-shm-usage',
  };
}
