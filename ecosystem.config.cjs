module.exports = {
  apps: [
    {
      name: 'campus-connect',
      script: 'node',
      args: 'server.mjs',
      env: {
        NODE_ENV: 'development',
        PORT: 3000
      },
      watch: false,
      instances: 1,
      exec_mode: 'fork'
    }
  ]
}
