// PM2 process list for production. Run from DEPLOY_PATH/current (the
// symlink the deploy workflow flips) — every path here is relative to
// that, so this file never needs the real DEPLOY_PATH baked into it.
// Logs go to DEPLOY_PATH/shared/logs, one level above `current`, so they
// survive a release being pruned.
module.exports = {
  apps: [
    {
      name: "api",
      cwd: "./apps/server",
      script: "dist/index.js",
      env: { NODE_ENV: "production" },
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_restarts: 10,
      min_uptime: "30s",
      error_file: "../shared/logs/api-error.log",
      out_file: "../shared/logs/api-out.log",
    },
    {
      name: "worker",
      cwd: "./apps/worker",
      script: "dist/index.js",
      env: { NODE_ENV: "production" },
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_restarts: 10,
      min_uptime: "30s",
      // BullMQ's worker.close() (called from this app's own SIGTERM
      // handler) waits for any active job to finish before resolving —
      // "finish active jobs, stop taking new ones." Generous so a
      // longer-running hop (an LLM call, a multi-step playbook dispatch)
      // isn't cut off mid-reload.
      kill_timeout: 30000,
      error_file: "../shared/logs/worker-error.log",
      out_file: "../shared/logs/worker-out.log",
    },
  ],
};
