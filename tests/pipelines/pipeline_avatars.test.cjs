const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const path = '/worker-avatars/pipeline/default.svg';
const preset = fs.readFileSync('web' + path, 'utf8');
const data = svg => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const env = {window: {addEventListener() {}}, document: {addEventListener() {}},
  setInterval() {}, esc: String, ICON: () => '', atob};
vm.runInNewContext(fs.readFileSync('web/ui/source-pipelines.js', 'utf8'), env);
const {pipelineIcon, sidebarAvatar} = env.window.RunTeamsSourcePipelines;

function icons(avatar_src) {
  const team = {data: {avatar_src, ui: {mode: 'creator'}},
    reference: {schema: 'runteams.local-pipeline-reference/1'}};
  return [sidebarAvatar(avatar_src), pipelineIcon(team), pipelineIcon(team, false)];
}

test('saved and built-in workflow images use the same themed preset in the rail, header and settings', () => {
  const expected = icons(path);
  assert.match(expected[1], /^<button .*aria-haspopup="dialog"/);
  assert.match(expected[2], /^<span .*aria-hidden="true"/);
  for (const markup of expected) assert.ok(markup.includes('src="' + path + '"'));
  for (const newline of ['\n', '\r\n']) {
    assert.deepEqual(icons(data(preset.replace(/\r?\n/g, newline))), expected);
  }
});

test('custom images and invalid attachments are left to the image renderer', () => {
  for (const src of [data(preset.replaceAll('#250e18', '#169868')), '/worker-avatars/pipeline/branch.svg',
    'data:image/svg+xml;base64,!', 'data:image/webp;base64,AAAA']) {
    for (const markup of icons(src)) assert.ok(markup.includes('src="' + src + '"'));
  }
});
