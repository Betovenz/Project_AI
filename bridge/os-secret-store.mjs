import { spawn } from "node:child_process";
import { chmod } from "node:fs/promises";

const POWERSHELL_DPAPI = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
$bytes = [Convert]::FromBase64String([string]$payload.data)
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ([string]$payload.mode -eq "protect") {
  $result = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)
} else {
  $result = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)
}
[Console]::Out.Write([Convert]::ToBase64String($result))
`;

let testProtector = null;

function runDpapi(mode, value) {
  if (process.platform !== "win32") {
    throw new Error("OS secret protection is unavailable on this platform");
  }
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      POWERSHELL_DPAPI,
    ], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`OS secret protection failed (${code})`));
        return;
      }
      const output = Buffer.concat(stdout).toString("utf8").trim();
      if (!output) {
        reject(new Error("OS secret protection returned no data"));
        return;
      }
      resolve(output);
    });
    child.stdin.end(JSON.stringify({
      mode,
      data: mode === "protect"
        ? Buffer.from(value, "utf8").toString("base64")
        : value,
    }));
  });
}

export async function protectSecret(value) {
  if (testProtector) return testProtector.protect(value);
  return runDpapi("protect", value);
}

export async function unprotectSecret(value) {
  if (testProtector) return testProtector.unprotect(value);
  const encoded = await runDpapi("unprotect", value);
  return Buffer.from(encoded, "base64").toString("utf8");
}

export function setSecretProtectorForTests(protector) {
  testProtector = protector || null;
}

export async function hardenSecretFile(filename) {
  await chmod(filename, 0o600).catch(() => {});
  if (process.platform !== "win32") return;
  const script = `
$ErrorActionPreference = "Stop"
$path = [Console]::In.ReadToEnd()
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
  $identity,
  [System.Security.AccessControl.FileSystemRights]::FullControl,
  [System.Security.AccessControl.AccessControlType]::Allow
)
$acl.AddAccessRule($rule)
[System.IO.File]::SetAccessControl($path, $acl)
`;
  await new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script,
    ], {
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error("ACL hardening failed"))));
    child.stdin.end(filename);
  }).catch(() => {});
}
