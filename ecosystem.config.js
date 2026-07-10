module.exports = {
  apps: [
    {
      name: 'engram-api',
      cwd: './services/engram-api',
      script: 'pnpm',
      args: 'start',
      env: {
        NODE_ENV: 'production',
        PATH: '/home/cartisien/.bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      },
      max_memory_restart: '512M',
      max_restarts: 10,
      restart_delay: 2000,
    },
    {
      name: 'engram-cloud',
      cwd: './services/engram-cloud',
      script: 'pnpm',
      args: 'start',
      env: {
        PORT: 3030,
        NODE_ENV: 'production',
      },
      max_memory_restart: '512M',
      max_restarts: 10,
      restart_delay: 2000,
    },
  ],
};
