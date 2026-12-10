import { createRequire } from "node:module";
import type { WindowsLogonResult } from "@netplus/shared";

/**
 * Windows credential validation through LogonUserW.
 *
 * The password is used only for the native call: it is never logged, stored,
 * returned, or written to the database. The trustworthy result is the Windows
 * SID from the logon token. This is credential validation, not NTLM/Kerberos
 * SSO; Kerberos/Negotiate requires a domain SPNEGO front end and is not
 * implemented here.
 */

const requireHere = createRequire(import.meta.url);
const LOGON32_LOGON_NETWORK = 3;
const LOGON32_PROVIDER_DEFAULT = 0;
const TOKEN_QUERY = 0x0008;
const TOKEN_USER_CLASS = 1;

interface NativeLogon {
  fn: Record<string, (...args: unknown[]) => unknown>;
  koffi: typeof import("koffi");
}

let native: NativeLogon | null | undefined;

function load(): NativeLogon | null {
  if (process.platform !== "win32") return null;
  if (native !== undefined) return native;
  try {
    const koffi = requireHere("koffi") as typeof import("koffi");
    const advapi32 = koffi.load("advapi32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    native = {
      koffi,
      fn: {
        LogonUserW: advapi32.func(
          "bool __stdcall LogonUserW(str16 username, str16 domain, str16 password, uint32 logonType, uint32 provider, _Out_ void **token)",
        ),
        GetTokenInformation: advapi32.func(
          "bool __stdcall GetTokenInformation(void *token, int infoClass, void *info, uint32 length, _Out_ uint32 *returned)",
        ),
        ConvertSidToStringSidW: advapi32.func(
          "bool __stdcall ConvertSidToStringSidW(void *sid, _Out_ void **text)",
        ),
        CloseHandle: kernel32.func("bool __stdcall CloseHandle(void *handle)"),
        LocalFree: kernel32.func("void *__stdcall LocalFree(void *memory)"),
      },
    };
    return native;
  } catch {
    native = null;
    return null;
  }
}

export function validateWindowsLogon(input: {
  username: string;
  password: string;
  domain?: string;
}): WindowsLogonResult {
  const api = load();
  if (!api) return { ok: false, error: "WINDOWS_AUTH_UNSUPPORTED" };
  const domain = input.domain && input.domain.length > 0 ? input.domain : ".";
  const token = [null] as unknown[];
  let success = false;
  try {
    success = Boolean(
      api.fn.LogonUserW!(
        input.username,
        domain,
        input.password,
        LOGON32_LOGON_NETWORK,
        LOGON32_PROVIDER_DEFAULT,
        token,
      ),
    );
  } catch {
    success = false;
  }
  if (!success || !token[0]) return { ok: false, error: "INVALID_CREDENTIALS" };
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const returned = [0] as number[];
    if (!api.fn.GetTokenInformation!(token[0], TOKEN_USER_CLASS, buffer, buffer.length, returned)) {
      return { ok: false, error: "LOGON_FAILED" };
    }
    const sid = api.koffi.decode(buffer, 0, "void*");
    if (!sid) return { ok: false, error: "LOGON_FAILED" };
    const text = [null] as unknown[];
    if (!api.fn.ConvertSidToStringSidW!(sid, text) || !text[0]) return { ok: false, error: "LOGON_FAILED" };
    try {
      const sidString = String(api.koffi.decode(text[0], "char16_t", -1));
      if (!/^S-1-5-\d+(-\d+)*$/.test(sidString)) return { ok: false, error: "LOGON_FAILED" };
      return {
        ok: true,
        sid: sidString,
        username: input.username,
        domain: domain === "." ? null : domain,
      };
    } finally {
      api.fn.LocalFree!(text[0]);
    }
  } finally {
    api.fn.CloseHandle!(token[0]);
  }
}
