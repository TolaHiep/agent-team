// Text written by agents or users is masked here before it reaches the journal, the chat store or the UI.
// Agents control this text, so every step is a single pass: no pattern may rescan the same characters.
const hidden = '[đã ẩn]';
const masked = (value) => value.startsWith('[đã');

function maskKeyBlocks(text) {
  const begin = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/g, end = /-----END [A-Z ]{0,40}PRIVATE KEY-----/g;
  let output = '', from = 0;
  for (let start; (start = begin.exec(text));) {
    end.lastIndex = begin.lastIndex;
    output += text.slice(from, start.index) + hidden;
    from = begin.lastIndex = end.exec(text) ? end.lastIndex : text.length;
  }
  return output + text.slice(from);
}

const passwordNames = [/(?:passw(?:or)?d|passphrase)$/i, /(?:^|[-_])(?:pass|pwd)$/i, /[a-z](?:Pass|Pwd)$/];
function labelKind(name) {
  const tail = name.slice(-40);
  if (passwordNames.some((pattern) => pattern.test(tail))) return 'password';
  if (/(?:(?:api|access|private|secret|encryption|signing)[-_]?key|secret|credentials?)$/i.test(tail)) return 'key';
  return /token$/i.test(tail) ? 'token' : null;
}
// Tells a secret from the next word of a sentence. `explicit` values are quoted or follow "=".
function secretValue(kind, value, explicit) {
  const digit = /\d/.test(value), word = /^[a-z]+$/i.test(value);
  if (masked(value)) return false;
  if (kind === 'password') return value.length >= 4 && (explicit || digit || (word && value.length >= 6));
  // Plain numbers are counts such as "token: 120000".
  if (value.length < 6 || /^[\d.,_%]+$/.test(value)) return false;
  return explicit || (kind === 'key' ? digit || word : digit && /[a-z]/i.test(value));
}
function maskLabels(text) {
  const names = /[\w-]+/g, separator = /\\?["']?\s{0,8}([:=])\s{0,8}(\\?["'])?/y;
  const values = { '"': /[^"\n]+/y, "'": /[^'\n]+/y, bare: /[^\s"',;&]+/y };
  let output = '', from = 0;
  for (let name; (name = names.exec(text));) {
    const kind = labelKind(name[0]);
    if (!kind) continue;
    separator.lastIndex = names.lastIndex;
    const found = separator.exec(text);
    if (!found) continue;
    const quote = found[2]?.at(-1), pattern = values[quote ?? 'bare'];
    pattern.lastIndex = separator.lastIndex;
    const value = pattern.exec(text)?.[0].replace(/\\$/, '');
    if (!value || !secretValue(kind, value, Boolean(quote) || found[1] === '=')) continue;
    output += text.slice(from, separator.lastIndex) + hidden;
    from = names.lastIndex = separator.lastIndex + value.length;
  }
  return output + text.slice(from);
}

const prefixed = /(?:^|[-_])(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|npm_|hf_|[srp]k_(?:live|test)_)([\w-]{8,})/;
const cloudKey = /(?:^|[-_])(?:(?:AKIA|ASIA)[A-Z0-9]{12}|AIza[\w-]{20})/;
const mixed = (text) => /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text);
function secretToken(part) {
  if (part.length < 12) return false;
  if (/\d/.test(prefixed.exec(part)?.[1] ?? '') || cloudKey.test(part)) return true;
  // Long random tokens: hexadecimal digests, or a long mix of lower case, upper case and digits.
  return part.length >= 32 && part.split(/[-_]/).some((piece) =>
    (piece.length >= 32 && /^[a-f0-9]+$/i.test(piece) && /\d/.test(piece) && /[a-f]/i.test(piece)) || (piece.length >= 16 && mixed(piece)));
}
function maskTokens(run) {
  const parts = run.split('.');
  if (parts.some((part, index) => parts[index + 1] && /(?:^|-)eyJ[\w-]{8}/.test(part))) return hidden;
  return parts.map((part) => (secretToken(part) ? hidden : part)).join('.');
}

export function maskSecrets(text) {
  return maskLabels(maskKeyBlocks(text)
    .replace(/(\bauthorization\\?["']?\s{0,8}[:=]\s{0,8}\\?["']?(?:(?:basic|bearer|digest|token)\s{1,8})?)(?!\[đã|(?:basic|bearer|digest|token)\s)[^\s"',;]{6,}/gi, '$1' + hidden)
    .replace(/(\bbearer\s{1,8})([\w.~+/=-]{8,})/gi, (all, label, value) => (/\d/.test(value) ? label + hidden : all))
    .replace(/(:\/\/[^\s:/@]*:)(?!\[đã)[^\s/]+(?=@)/g, '$1' + hidden)
    .replace(/(mật khẩu["']?(?:\s{0,8}([:=])|\s{1,8}là)\s{0,8}(["']?))([^\s"',;&]+)/giu, (all, label, sign, quote, value) =>
      ((sign ? secretValue('password', value, Boolean(quote) || sign === '=') : !masked(value) && value.length >= 6 && /\d/.test(value) && /[a-z]/i.test(value))
        ? label + hidden : all)))
    .replace(/[\w.-]{12,}/g, maskTokens);
}

// Characters nobody can see or that turn the reading direction, so a text could show something else than it says. In text
// for the screen an emoji keeps the joiner between its parts and the selector for its coloured form.
const invisible = String.raw`[\p{Cf}\p{Default_Ignorable_Code_Point}]`, picture = String.raw`\p{Extended_Pictographic}`;
const unseen = new RegExp(String.raw`(?!(?<=${picture})[\ufe0e\ufe0f]|\ufe0f(?=\u20e3)|(?<=[${picture}\p{Emoji_Modifier}]\ufe0f?)\u200d(?=${picture}))` + invisible, 'gu');
const deceptive = new RegExp(invisible + String.raw`|[\u2028\u2029]|[^\P{Cc}\n\t]`, 'u');
export const withoutUnseen = (text) => text.replace(unseen, '');
export const unseenInText = (text) => text.search(unseen) >= 0 || /[^\P{Cc}\n\t\r]|\r(?!\n)/u.test(text);
export const unseenInCode = (text) => deceptive.test(text); // Paths and commands: no exception for emoji.

// Files that hold keys or passwords by their name, in any folder: their contents never go to a provider.
const named = (names) => new RegExp('^(?:' + names.join('|') + ')$', 'i');
const keyNames = ['\\.env.*', '.*\\.env(?:\\..*)?', 'id_(?:rsa|dsa|ecdsa|ed25519|xmss).*', '\\.ssh', '\\.aws', '\\.docker', '\\.dockercfg', '\\.kube', '\\.vault-token', '\\.npmrc', '[._]netrc', '\\.pypirc', '\\.pgpass',
  '\\.htpasswd', '\\.git-credentials', '\\.dev\\.vars.*', 'local\\.settings\\.json', 'kubeconfig.*', '\\.mcp\\.json', '\\.yarnrc\\.yml', 'service-account.*\\.json', 'serviceAccountKey.*\\.json', '.*\\.(?:tfvars(?:\\.json)?|tfstate(?:\\..*)?|pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx)'];
const keyName = named(keyNames), privateName = named([...keyNames, 'credentials.*', 'secrets?\\..*']);
// Templates list the names of settings. Only as a file: a folder of that name opens no way in.
const template = /^\.env\.(?:example|sample|template)$/i;
const partsOf = (path) => path.split(/[\\/]/);
export const templateFile = (path) => template.test(partsOf(path).at(-1));
const holds = (names, path) => partsOf(path).some((part, i, { length }) => names.test(part) && !(i === length - 1 && template.test(part)));
// Source code may carry such a name; whatever is not known to be source code counts as data.
const isCode = (path) => /\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kts?|cs|fs|rb|php|swift|scala|dart|c|cc|cpp|h|hpp|m|exs?|erl|clj|lua|html?|s?css)$/i.test(partsOf(path).at(-1));
const inSecrets = (path) => /^[^.]*$|\.(?:json|ya?ml|txt|env|toml|ini|cfg|conf|properties)$/i.test(partsOf(path).at(-1)) && partsOf(path).slice(0, -1).some((part) => /^secrets$/i.test(part));
// Names that say little without their folder: the keys of Composer, unless the file holds translations, and what the AI tools and editors keep in theirs.
const byFolder = (path) => { const name = partsOf(path).at(-1), folders = partsOf(path).slice(0, -1);
  return (/^auth\.json$/i.test(name) && !folders.some((part) => /^(?:locales?|i18n|lang|translations|messages)$/i.test(part))) || /^(?:\.claude\/settings\.local|\.(?:claude|gemini)\/settings|\.(?:claude|cursor|gemini|vscode)\/mcp)\.json$|^\.codex\/config\.toml$/i.test(folders.at(-1) + '/' + name); };
export const privateFile = (path) => holds(privateName, path) || inSecrets(path) || byFolder(path);
// Private, and not possibly source code such as credentials.ts.
export const keyFile = (path) => holds(keyName, path) || (!isCode(path) && privateFile(path));

// The way back for a masked text an agent has edited: lines it kept get their values again. null when one cannot be placed.
export function unmasked(edited, original) {
  const lines = original.split(/\r?\n/), shown = maskSecrets(original).split(/\r?\n/), own = new Map();
  if (shown.length === lines.length) shown.forEach((line, i) => { if (line !== lines[i]) own.set(line, own.has(line) && own.get(line) !== lines[i] ? line : lines[i]); });
  const text = edited.split(/(\r?\n)/).map((line) => own.get(line) ?? line).join('');
  return text.includes(hidden) ? null : text;
}

// Never ends in half a character or in a joiner without its second part.
export const cutText = (text, length) => text.slice(0, length).replace(/\u200d?[\ud800-\udbff]?$/, '');
// One display line of at most `max` characters, or undefined when there is nothing to show.
export function shortText(value, max) {
  if (typeof value !== 'string') return undefined;
  let source = value;
  if (value.length > max * 16) {
    // The last word may be a secret cut in half, too short to be recognised; it is dropped.
    source = value.slice(0, max * 16);
    let end = source.length;
    while (end && !/\s/.test(source[end - 1])) end--;
    source = source.slice(0, end || source.length);
  }
  const line = maskSecrets(withoutUnseen(source)).replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (!line) return undefined;
  return line.length <= max ? line : cutText(line, max - 1) + '…';
}
