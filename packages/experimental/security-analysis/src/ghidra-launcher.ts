/** Translate operator-selected Ghidra and JDK paths into the fixed headless launcher. @module */
import * as hostPath from 'node:path'
import { z } from 'zod'
import type { SecurityToolPin } from './local-tools.ts'
import type { SecurityEnvironment, ToolInstallation } from './workbench/providers.ts'

const utilityPath = '/Ghidra/Framework/Utility/lib/Utility.jar'
const classLoader = '-Djava.system.class.loader=ghidra.GhidraClassLoader'
const headlessClass = 'ghidra.app.util.headless.AnalyzeHeadless'

/** Installation identity returned by the packaged probe after checking the distribution and selected JDK. */
export const ghidraInstallationSchema = z.object({ version: z.string().min(1), location: z.string().min(1), javaVersion: z.string().min(1),
  javaHome: z.string().min(1), architecture: z.string().min(1) }).strict()

/** Read the distribution directory from a configured launcher for display in the editor.
 * @param prefixArgs - saved launcher arguments.
 * @returns distribution directory when the classpath names its Utility JAR.
 */
export function ghidraDistributionDirectory(prefixArgs: readonly string[]): string | undefined {
  const utility = prefixArgs[2]
  return utility?.replaceAll('\\', '/').endsWith(utilityPath) ? utility.slice(0, -utilityPath.length) : undefined
}

/** Build the Java executable path inside an operator-selected JDK.
 * @param kind - environment owning the directory.
 * @param directory - absolute JDK directory.
 * @returns the platform's Java executable in its bin directory.
 */
export function ghidraJavaExecutable(kind: SecurityEnvironment['kind'], directory: string): string {
  const path = kind === 'docker' ? hostPath.posix : hostPath
  if (!path.isAbsolute(directory) || directory.includes('\0')) throw new Error('Choose an absolute JDK directory')
  return path.join(directory, 'bin', kind !== 'docker' && process.platform === 'win32' ? 'java.exe' : 'java')
}

/** Validate the fixed launcher before invoking a selected Java executable.
 * @param kind - execution environment owning these paths.
 * @param tool - pinned Java executable and Ghidra launcher.
 * @returns distribution directory and validated launcher arguments.
 */
export function ghidraLauncherRoot(kind: SecurityEnvironment['kind'], tool: Pick<ToolInstallation, 'command' | 'prefixArgs'>):
{ directory: string; prefixArgs: string[] } {
  const args = tool.prefixArgs ?? []
  const path = kind === 'docker' ? hostPath.posix : hostPath
  const directory = ghidraDistributionDirectory(args)
  if (!path.isAbsolute(tool.command) || !/(?:^|[/\\])java(?:\.exe)?$/u.test(tool.command)
    || args.length !== 5 || args[0] !== classLoader || args[1] !== '-cp' || !directory || !path.isAbsolute(directory)
    || args[3] !== 'ghidra.Ghidra' || args[4] !== headlessClass)
    throw new Error('Ghidra headless requires an absolute selected Java executable and the fixed Ghidra Utility.jar launcher prefix')
  return { directory, prefixArgs: args }
}

/** Construct a launcher from explicit paths inside the selected execution environment.
 * @param kind - environment owning both paths.
 * @param directory - absolute Ghidra distribution directory.
 * @param java - absolute Java executable from the selected JDK.
 * @returns literal executable and arguments ready for compatibility inspection.
 */
export function ghidraLauncherPin(kind: SecurityEnvironment['kind'], directory: string, java: string): SecurityToolPin {
  const path = kind === 'docker' ? hostPath.posix : hostPath
  if (!path.isAbsolute(directory) || directory.includes('\0') || java.includes('\0'))
    throw new Error('Select an absolute Ghidra distribution directory and Java executable')
  const pin = { command: java, prefixArgs: [classLoader, '-cp', path.join(directory, utilityPath), 'ghidra.Ghidra', headlessClass],
    versionArgs: ['-help'] }
  ghidraLauncherRoot(kind, pin)
  return pin
}
