export default {
  reporter: [['junit', { outputFile: '.team/junit.xml' }]],
  use: { baseURL: 'http://127.0.0.1:4918' },
  webServer: { command: 'node server.mjs 4918', url: 'http://127.0.0.1:4918/', reuseExistingServer: false },
};
