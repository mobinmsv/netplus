# Windows session research

Measured on this host (Windows 11 Pro 22000) and from documented Win32
behavior. Confidence tags are explicit; do not treat a definition as a
measured security result.

## The four concepts are different

| Concept | What it is | What it is not |
|---|---|---|
| Logon session | LSA security context created by authentication; owns the user's token | Not a Terminal Services session and not a desktop |
| Session ID | Windows session that owns processes, window stations and the display | Not the same as a logon session; session 0 is services |
| Window station | Object that holds desktops, clipboard and atom tables; `WinSta0` is the interactive one | Not a user session; a station can hold many desktops |
| Desktop object | Window namespace with an input queue; windows and menus live here | Not a security boundary by itself |
| Private desktop | Another desktop object in an existing window station | **Not** a new logon session, session ID, or secure sandbox |

## Measured facts (`E-014`)

- `CreateDesktopW` on `WinSta0` created the desktop **inside session 2**, the
  same interactive session as the caller.
- A WinForms window launched with `STARTUPINFO.lpDesktop` on that desktop was
  real: 12 windows were enumerated, the 640x480 form was `visible=True`.
- `OpenInputDesktop` returned `Default`; the probe desktop was **not** the
  input desktop.
- `PrintWindow` with `PW_RENDERFULLCONTENT` returned false; without the flag it
  returned true but the bitmap was **black** (average brightness 0.0).
- The WGC window helper refused it: `target window is not valid`.
- No `SwitchDesktop` was called: it would replace the physical console view.

## API behavior that matters

| API | Does | Does not |
|---|---|---|
| `CreateDesktop` | Creates a desktop object with its own window namespace and input queue | Create a session, logon, token, or security boundary |
| `SetThreadDesktop` | Binds a thread to a desktop before it creates windows | Change the session or isolate the process's filesystem/registry |
| `SwitchDesktop` | Makes a desktop the session's input/visible desktop | Create a second session; it hijacks the physical console |
| `OpenInputDesktop` | Opens the desktop currently receiving input | Grant access to another session's desktop |
| `SetTokenInformation(TokenSessionId)` | Moves a token to an existing session (needs SE_TCB) | Create a new session |
| `WTSQueryUserToken` | Gets the token of an existing logged-on session | Create a session |
| `LogonUser` | Creates a logon session and token | Create an interactive Terminal Services session or desktop |
| `CreateProcessAsUser` | Starts a process with a token, on a chosen desktop | Create the desktop/session if they do not exist |

## Windows edition limits

- This host is Windows 11 Pro: session 0 services, one active console session
  (2), and an RDP listener. Client Windows does not provide concurrent
  multi-user RDS sessions; Windows Server with RDS and CALs does.
- Two sessions for two users at the same time, each actively captured and
  controlled, is **not possible on this host** without Server RDS or VMs. Fast
  user switching keeps a disconnected session but only one is interactive.
- `termserv`/`termsrv.dll` patching, CAL bypass or activation tricks are out of
  scope and must never be used.

## Capture and input consequences

- WGC monitor captures what the session displays; DXGI Desktop Duplication
  duplicates the output. Both see the **input/visible** desktop, not an
  arbitrary private desktop.
- WGC window capture works for normal visible windows; it fails for a window on
  a non-input private desktop (measured).
- `SendInput` targets the input desktop. `PostMessage` to a specific window can
  deliver some messages but does not reproduce focus, global shortcuts,
  Alt+Tab, Start or drag semantics. It is not a remote-desktop input path.
- Therefore an invisible private desktop cannot be captured and controlled with
  the supported APIs on this host. Making it visible requires `SwitchDesktop`,
  which takes over the physical console.
