// Friendly version check: the project relies on the built-in node:sqlite module,
// which is only available (without flags) from Node 22.13 onwards.
const [major, minor] = process.versions.node.split('.').map(Number);

const supported = major > 22 || (major === 22 && minor >= 13);

if (!supported) {
  console.error(
    `Node ${process.versions.node} is too old. This project needs Node 22.13 or newer ` +
      '(Node 24 LTS recommended) because it uses the built-in node:sqlite module.'
  );
  process.exit(1);
}
