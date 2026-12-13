import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { join } from "node:path"
const INSTALL = process.env.DSH_INSTALL_DIR
const require = createRequire(pathToFileURL(join(INSTALL, "package.json")))
const needed = [
  "@deepseek-ai/dsh-persona",
  "@deepseek-ai/dsh-agent-instructions",
  "@deepseek-ai/dsh-tool-web",
  "@deepseek-ai/dsh-tool-fs",
  "@deepseek-ai/dsh-tool-fs-search",
  "@deepseek-ai/dsh-tool-bash",
  "@deepseek-ai/dsh-tool-pwsh",
]
let bad = 0
for (const n of needed) {
  try { require.resolve(n + "/package.json", { paths: [INSTALL] }); console.log("OK      " + n) }
  catch { bad++; console.log("MISSING " + n) }
}
console.log(bad === 0 ? "\nAll preset children resolve." : `\n${bad} missing`)
process.exit(bad === 0 ? 0 : 1)
