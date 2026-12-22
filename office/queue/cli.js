// Agentopolis: ejecuta un CLI sin ventana y recoge su salida.
'use strict';

const { spawn, execFile } = require('child_process');

const SILENCE_MS = 30 * 60 * 1000; // sin decir nada durante este tiempo se da por atascado
const MAX_OUTPUT = 32 * 1024 * 1024;
const MAX_ERROR = 4000;

// en Windows, matar el proceso deja vivos a sus hijos (tests, servidores…)
function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGKILL');
}

/**
 * @param {{ file: string, args: string[], cwd: string, env: object, prompt: string, silenceMs?: number }} job
 * @returns {{ pid: number | undefined, done: Promise<{ code: number | null, stdout: string, stderr: string, stuck: boolean }>, kill: () => void }}
 */
function runCli({ file, args, cwd, env, prompt, silenceMs = SILENCE_MS }) {
  const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const kill = () => killTree(child);
  const done = new Promise((resolve, reject) => {
    let stdout = '', stderr = '', stuck = false, timer = null;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { stuck = true; kill(); }, silenceMs); };
    alive();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    // si se pasa del máximo se conserva el final, que es donde está el resultado
    child.stdout.on('data', d => { alive(); stdout += d; if (stdout.length > MAX_OUTPUT * 2) stdout = stdout.slice(-MAX_OUTPUT); });
    child.stderr.on('data', d => { alive(); stderr = (stderr + d).slice(-MAX_ERROR); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, stuck }); });
    child.stdin.on('error', () => {}); // ha terminado antes de leerlo: lo cuenta 'close'
    child.stdin.end(prompt);
  });
  return { pid: child.pid, done, kill };
}

const START_MARGIN_MS = 10000;
/**
 * Cierra un CLI que siguió vivo porque la oficina murió sin despedirse. Solo si es el mismo proceso:
 * Windows reutiliza los números, así que también tiene que coincidir la hora a la que empezó.
 */
function killLeftover({ pid, at }) {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || !Number.isInteger(at)) return Promise.resolve();
  const script = `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p -and [Math]::Abs(([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() - ${at}) -lt ${START_MARGIN_MS}) { taskkill /PID ${pid} /T /F }`;
  return new Promise(resolve => { execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30000 }, () => resolve()); });
}

module.exports = { runCli, killLeftover };
