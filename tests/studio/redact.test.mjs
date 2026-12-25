import test from 'node:test';
import assert from 'node:assert/strict';
import { keyFile, maskSecrets, privateFile, shortText } from '../../tools/studio/redact.mjs';

// Ghép chuỗi lúc chạy để công cụ quét khoá không nhận nhầm dữ liệu thử là khoá thật.
const fake = (prefix, body) => prefix + body;

test('AC-UX-05 key-like strings are masked while ordinary Vietnamese text stays', () => {
  const secrets = [
    fake('sk-', 'ant-api03-abcDEF1234567890abcDEF'), fake('sk-', 'proj-Abc123Abc123Abc123Abc123'), fake('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'),
    fake('github_pat_', '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz'), fake('AKIA', 'IOSFODNN7EXAMPLE'), fake('AIza', 'SyA1234567890abcdefghijklmnopqrstuv'),
    fake('xoxb-', '123456789012-abcdefghijkl'), fake('eyJ', 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123456_-abc'),
    'a3f5c9d2e8b14f60a3f5c9d2e8b14f60a3f5c9d2', 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LmN',
  ];
  for (const secret of secrets) {
    const masked = maskSecrets(`Khoá là ${secret}, xong nhé`);
    assert.doesNotMatch(masked, new RegExp(secret.slice(0, 12).replace(/[-_.]/g, '\\$&')), secret);
    assert.match(masked, /^Khoá là .*xong nhé$/);
  }
  for (const [text, hidden] of [['password = hunter2xyz', 'hunter2xyz'], ['API_KEY: "abc-def-ghi"', 'abc-def-ghi'], ['mật khẩu: matkhau123', 'matkhau123'],
    ['Authorization: Bearer abc.def-ghi123', 'abc.def-ghi123'], ['postgres://admin:s3cr3t@db/x', 's3cr3t']])
    assert.ok(!maskSecrets(text).includes(hidden), text);
  const pem = '-----BEGIN PRIVATE KEY-----\nMIIabc\nxyz\n-----END PRIVATE KEY-----';
  assert.doesNotMatch(maskSecrets('khoá\n' + pem + '\nhết'), /MIIabc|xyz/);
  for (const text of ['Đã sửa bộ lọc giá trong src/FilterPanel.tsx, 12/14 test đạt.', 'Đã dùng token: 120000 cho việc này', 'Xem design-review-2026-12-21-agent-studio-desktop.md'])
    assert.equal(maskSecrets(text), text);
});

test('AC-UX-05 short text is one line, masked before it is cut and never longer than its limit', () => {
  assert.equal(shortText('  Dòng một\n\tdòng\u0000 hai\u202e  ', 280), 'Dòng một dòng hai');
  const long = shortText('a'.repeat(300), 280);
  assert.equal(long.length, 280); assert.ok(long.endsWith('…'));
  assert.ok(shortText('x' + '😀'.repeat(200), 280).isWellFormed());
  const secret = fake('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
  assert.doesNotMatch(shortText('b'.repeat(270) + ' ' + secret, 280), /ghp_/);
  for (const value of [undefined, null, 42, {}, '', ' \n ']) assert.equal(shortText(value, 280), undefined);
});

test('AC-UX-05 labelled secrets are hidden in every common spelling and a second pass changes nothing', () => {
  const aws = 'wJalrXUtnFEMI/K7MDENG/' + 'bPxRfiCYEXAMPLEKEY';
  for (const [text, hidden] of [
    ['AWS_SECRET_ACCESS_KEY=' + aws, 'wJalr'], ['aws_secret_access_key: ' + aws, 'bPxRfi'], ['PRIVATE_KEY=abc123def456', 'abc123'], ['client_secret=abcDEF12345', 'abcDEF'],
    ['DB_PASS=hunter2xyz', 'hunter2'], ['dbPass: "hunter2xyz"', 'hunter2'], ['pwd=hunter2xyz', 'hunter2'], ['access_key=abcdefgh123', 'abcdefgh'], ['password=ab12c', 'ab12c'],
    ['Authorization: Basic YWRtaW46aHVudGVyMg==', 'YWRt'], ['authorization: "Bearer abc.def"', 'abc.def'], ['gửi Bearer abc123def456 lên', 'abc123'],
    ['redis://:hunter2pass@db', 'hunter2'], ['postgres://admin:p@ss@db/x', 'p@ss'], ['https://x.vn/a?user=b&password=hunter2xyz&next=1', 'hunter2'],
    ['{"password":"12345678"}', '12345678'], ['{\\"password\\":\\"abc 12345\\"}', '12345'], ['{"password":"mot hai ba"}', 'hai'], ['mật khẩu là hunter2xyz', 'hunter2'], ['Mật khẩu: matkhau', 'matkhau'],
    ['sk_' + 'live_51HabcDEF', '51Habc'], ['config=password=abc12345', 'abc12345'],
  ]) {
    const masked = maskSecrets(text);
    assert.ok(!masked.includes(hidden), masked); assert.match(masked, /\[đã ẩn\]/, text);
    assert.equal(maskSecrets(masked), masked);
  }
  assert.equal(maskSecrets('https://x.vn/a?password=hunter2xyz&next=1'), 'https://x.vn/a?password=[đã ẩn]&next=1');
});

test('AC-UX-05 ordinary Vietnamese and technical sentences are left alone', () => {
  for (const text of [
    'Mật khẩu: bắt buộc nhập, tối thiểu 8 ký tự', 'mật khẩu là trường bắt buộc', 'Quên mật khẩu 2 lần thì khoá', 'Token: Claude Code đã dùng 1.200, còn lại chưa đo', 'token = 120000',
    'max_tokens=4096', 'Sửa compass: hướng bắc', 'Thiết kế basic functionality trước', 'Xem http://127.0.0.1:4175/a:b và a@b.c', 'Bước 1: chạy npm_config_registry rồi task-force-management',
    'Xem Design-Review-2026-12-21-Agent-Studio-Desktop.md', 'src/components/FilterPanel/FilterPanel.module.css', 'Sếp ơi, em đã sửa xong 3 tệp: a.mjs, b.mjs, c.mjs.', 'authentication: đăng nhập bằng Google',
  ]) assert.equal(maskSecrets(text), text);
});

test('AC-UX-05 a secret that crosses the internal cut never shows its beginning', () => {
  const secret = fake('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
  for (let pad = 4400; pad < 4500; pad += 3) assert.doesNotMatch(shortText('Xong' + ' '.repeat(pad) + secret + ' hết', 280) ?? '', /ghp_/);
});

test('AC-UX-05 security text for the screen loses every invisible or turning character, but keeps joined emoji and Vietnamese', () => {
  const visible = 'Cả nhà 👨‍👩‍👧, 👩🏽‍💻 và 🏳️‍🌈 ⚠️ 1️⃣ ' + 'đã sửa bộ lọc giá'.normalize('NFD');
  assert.equal(shortText(visible, 280), visible);
  const tags = [...'xoá hết'].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) & 0x7f))).join('');
  for (const hidden of ['\u202e', '\u2066', '\u200b', '\u200d', '\u200e', '\u00ad', '\u061c', '\ufeff', '\u3164', '\ufe0f', '\u{e0100}', '\u{1d173}', tags])
    assert.equal(shortText('lệnh' + hidden + ' thật', 280), 'lệnh thật', JSON.stringify(hidden));
  const secret = fake('ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
  for (const hidden of ['\ufe0f', '\u200d', '\u{e0041}', '\u00ad']) assert.equal(shortText(secret.slice(0, 9) + hidden + secret.slice(9), 280), '[đã ẩn]', JSON.stringify(hidden));
  // Cut inside a joined emoji: neither half a character nor a joiner without its second part is left.
  for (let max = 5; max < 14; max++) assert.doesNotMatch(shortText('👨‍👩‍👧‍👦'.repeat(3), max), /\u200d…$|[\ud800-\udbff]…$/);
});

test('AC-CHAT-07 security SSH keys and environment files are private by name, ordinary id_ files and templates are not', () => {
  for (const path of ['id_rsa', 'ID_RSA', 'id_dsa', 'id_ecdsa', 'id_ecdsa_sk', 'id_ed25519', 'id_ed25519_sk', 'id_xmss', 'id_rsa.pub', 'id_rsa.bak', 'id_rsa_work', 'id_ed25519-github', 'keys/id_rsa/x', 'keys\\id_rsa',
    '.env', '.env.local', '.env.production', 'prod.env', '.env.example.local', '.env.examples', '.env.example/.env', '.env.example/x.txt', '.env.sample\\x.txt', '.env/.env.example',
    'credentials.ts', 'secrets.json', '.npmrc', 'server.key', 'AuthKey_1.p8', 'serviceAccountKey.json', 'serviceAccountKey-prod.json', 'secrets/db.json', 'secrets/prod/a.YAML', 'Secrets/db.yml', 'secrets/note.txt', 'secrets/app.env', 'secrets/db_password', '.dev.vars', '.dev.vars.production', 'local.settings.json', 'auth.json', 'php/auth.json', 'kubeconfig', 'kubeconfig-prod.yaml', '.claude/settings.local.json', 'a/.Claude/settings.local.json', '.mcp.json', '.yarnrc.yml', '.cursor/mcp.json', 'a/.VSCode/MCP.json', '.gemini\\mcp.json', '.claude/mcp.json', '.gemini/settings.json', '.claude/settings.json', '.codex/config.toml', 'secrets/db.toml', 'secrets/db.ini']) assert.equal(privateFile(path), true, path);
  for (const path of ['id_card.ts', 'src/id_generator.py', '.env.example', 'conf/.env.sample', '.ENV.Template', 'src/secrets/index.ts', 'secrets/vault.py', 'docs/secrets-guide.txt', 'serviceAccounts.ts', 'src/locales/vi/auth.json', 'i18n/auth.json', 'messages/en/auth.json', 'src/auth.ts', 'settings.local.json', 'src/mcp.json', 'mcp.json', '.vscode/settings.json', 'src/settings.json']) assert.equal(privateFile(path), false, path);
});

test('AC-CHAT-07 security only a name with the ending of a programming language may be source code, everything else is data', () => {
  for (const path of ['.streamlit/secrets.toml', 'conf/credentials.ini', 'conf/secrets.properties', 'credentials', 'credentials.ts.bak', 'credentials.xml', 'secrets.sh', 'credentials.JSON', '.codex/config.toml', '.claude/settings.json'])
    assert.equal(keyFile(path), true, path);
  for (const path of ['src/credentials.ts', 'credentials.test.tsx', 'secrets.py', 'credentials.go', 'Credentials.java', 'secrets.RS', 'credentials.vue', 'credentials.d.mts', 'secrets.kt', 'credentials.cs', 'secrets.rb', 'secrets.php'])
    assert.deepEqual([privateFile(path), keyFile(path)], [true, false], path);
});
