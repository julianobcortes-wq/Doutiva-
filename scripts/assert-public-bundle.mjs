/**
 * Fails if embedded lesson content is shipped in the public client bundle.
 * Run after `npm run build`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), ".output", "public");

const needles = [
  { name: "SURMOUNT", re: /SURMOUNT/ },
  { name: "bulas para obesidade", re: /bulas para obesidade/ },
  { name: "case rationale", re: /Dupla correção: produto irregular/ },
  { name: "correct:!0", re: /correct:!0/ },
  { name: "correct:true", re: /correct:true/ },
];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

let files;
try {
  files = walk(root);
} catch {
  console.error(`assert-public-bundle: missing ${root}. Run npm run build first.`);
  process.exit(1);
}

const hits = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file);
  } catch {
    continue;
  }
  // Client assets are JS/CSS/HTML/maps. Skip binary images.
  if (!/\.(js|mjs|css|html|json|map|txt|svg)$/i.test(file)) continue;
  const source = text.toString("utf8");
  for (const needle of needles) {
    if (needle.re.test(source)) hits.push(`${needle.name} in ${file}`);
  }
}

if (hits.length) {
  console.error("assert-public-bundle: embedded lesson content leaked into .output/public");
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}

console.log(`assert-public-bundle: ok (${files.length} files under .output/public, none contain the lesson secrets)`);
