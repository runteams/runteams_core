/* Shared page code: web/index.html followed by the scripts split out of it. */
const fs = require('node:fs');
const path = require('node:path');
const web = path.join(__dirname, '../web');
const scripts = ['results', 'documents', 'document-reader', 'document-table', 'document-revisions', 'tasks', 'task-runs',
  'conversation-composer', 'conversation-panel', 'workspace-windows', 'sidebar', 'trash', 'channels',
  'worker-avatars', 'employee-desk', 'detail-drawer', 'markdown', 'automation-schedule', 'local-asset-grants',
  'device-preferences', 'page-navigation', 'workspace-refresh', 'page-render', 'board-scroll'];
const pageSource = (index = path.join(web, 'index.html')) =>
  [index, ...scripts.map(name => path.join(web, 'modules', name + '.js'))]
    .map(file => fs.readFileSync(file, 'utf8')).join('\n');
const conversationScripts = ['conversation', 'conversation-trace', 'conversation-questions', 'conversation-messages',
  'conversation-drafts', 'conversation-input', 'conversation-queue'];
const conversationSource = () => conversationScripts
  .map(name => fs.readFileSync(path.join(web, 'modules', name + '.js'), 'utf8')).join('\n');
module.exports = {pageSource, conversationSource};
