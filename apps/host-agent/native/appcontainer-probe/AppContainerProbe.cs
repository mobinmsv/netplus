using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32;

// NetPlus P-040 AppContainer adversarial probe.
//
// This probe is intentionally run *inside* the AppContainer launch adapter and
// writes a machine-readable result file into the session directory. It measures
// what the OS actually denies; it does not decide policy and it never claims a
// denial it did not observe. Compile with the in-box .NET Framework compiler:
//
//   csc.exe /nologo /target:exe /out:<session>\AppContainerProbe.exe AppContainerProbe.cs
//
// No NuGet packages, no network, no service installation and no machine policy
// changes are required.
internal static class AppContainerProbe
{
    private const uint TokenQuery = 0x0008;
    private const int TokenIsAppContainer = 29;
    private const int TokenAppContainerSid = 31;
    private const int TokenPrivileges = 3;
    private const int TokenIntegrityLevel = 25;
    private const uint DesktopReadObjects = 0x0001;
    private const uint DesktopAllAccess = 0x000F01FF;
    private const uint WmNull = 0x0000;
    private const uint ProcessQueryInformation = 0x0400;
    private const uint ProcessVmRead = 0x0010;
    private const uint ScManagerConnect = 0x0001;
    private const uint ServiceQueryStatus = 0x0004;

    [StructLayout(LayoutKind.Sequential)]
    private struct Luid
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LuidAndAttributes
    {
        public Luid Luid;
        public uint Attributes;
    }

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool LookupPrivilegeName(string systemName, ref Luid luid, StringBuilder name, ref int nameLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint desiredAccess, bool inheritHandle, int processId);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr OpenSCManager(string machineName, string databaseName, uint desiredAccess);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr OpenService(IntPtr scManager, string serviceName, uint desiredAccess);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool CloseServiceHandle(IntPtr handle);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool OpenClipboard(IntPtr newOwner);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseClipboard();

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr processHandle, uint desiredAccess, out IntPtr tokenHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetTokenInformation(IntPtr tokenHandle, int tokenInformationClass, IntPtr tokenInformation, uint tokenInformationLength, out uint returnLength);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LocalFree(IntPtr hMem);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr GetShellWindow();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint desiredAccess);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateDesktop(string name, string device, IntPtr devmode, uint flags, uint desiredAccess, IntPtr securityAttributes);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr desktop);

    private sealed class Check
    {
        public bool Ok;
        public int Win32;
        public int HResult;
        public string Detail = "";
    }

    private static string JsonEscape(string value)
    {
        StringBuilder builder = new StringBuilder();
        foreach (char c in value)
        {
            switch (c)
            {
                case '\\': builder.Append("\\\\"); break;
                case '"': builder.Append("\\\""); break;
                case '\r': builder.Append("\\r"); break;
                case '\n': builder.Append("\\n"); break;
                case '\t': builder.Append("\\t"); break;
                default:
                    if (c < 32) builder.Append("\\u").Append(((int)c).ToString("x4"));
                    else builder.Append(c);
                    break;
            }
        }
        return builder.ToString();
    }

    private static string CheckJson(Check check)
    {
        return "{\"ok\":" + (check.Ok ? "true" : "false")
            + ",\"win32\":" + check.Win32
            + ",\"hresult\":" + check.HResult
            + ",\"detail\":\"" + JsonEscape(check.Detail) + "\"}";
    }

    private static Check Run(Func<string> action)
    {
        Check result = new Check();
        try
        {
            result.Ok = true;
            result.Detail = action();
        }
        catch (Exception ex)
        {
            result.Ok = false;
            result.HResult = ex.HResult;
            Win32Exception win32 = ex as Win32Exception;
            UnauthorizedAccessException unauthorized = ex as UnauthorizedAccessException;
            SecurityException security = ex as SecurityException;
            if (win32 != null) result.Win32 = win32.NativeErrorCode;
            else if (unauthorized != null) result.Win32 = ex.HResult & 0xFFFF;
            else if (security != null) result.Win32 = 0;
            result.Detail = ex.GetType().Name + ": " + ex.Message.Replace("\r", " ").Replace("\n", " ");
        }
        return result;
    }

    private static string TokenIdentity(out bool isAppContainer, out string appContainerSid)
    {
        isAppContainer = false;
        appContainerSid = "";
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token))
            return "open-token-failed:" + Marshal.GetLastWin32Error();
        try
        {
            IntPtr isContainer = Marshal.AllocHGlobal(4);
            try
            {
                uint needed;
                if (GetTokenInformation(token, TokenIsAppContainer, isContainer, 4, out needed))
                    isAppContainer = Marshal.ReadInt32(isContainer) != 0;
            }
            finally
            {
                Marshal.FreeHGlobal(isContainer);
            }

            uint sidNeeded;
            GetTokenInformation(token, TokenAppContainerSid, IntPtr.Zero, 0, out sidNeeded);
            if (sidNeeded > 0)
            {
                IntPtr sidBuffer = Marshal.AllocHGlobal((int)sidNeeded);
                try
                {
                    uint returned;
                    if (GetTokenInformation(token, TokenAppContainerSid, sidBuffer, sidNeeded, out returned))
                    {
                        IntPtr sid = Marshal.ReadIntPtr(sidBuffer);
                        IntPtr stringSid;
                        if (sid != IntPtr.Zero && ConvertSidToStringSid(sid, out stringSid))
                        {
                            appContainerSid = Marshal.PtrToStringUni(stringSid) ?? "";
                            LocalFree(stringSid);
                        }
                    }
                }
                finally
                {
                    Marshal.FreeHGlobal(sidBuffer);
                }
            }
        }
        finally
        {
            CloseHandle(token);
        }
        return WindowsIdentity.GetCurrent().Name;
    }

    private static string ReadTokenPrivileges()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            uint needed;
            GetTokenInformation(token, TokenPrivileges, IntPtr.Zero, 0, out needed);
            if (needed == 0) return "";
            IntPtr buffer = Marshal.AllocHGlobal((int)needed);
            try
            {
                uint returned;
                if (!GetTokenInformation(token, TokenPrivileges, buffer, needed, out returned))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                int count = Marshal.ReadInt32(buffer);
                int entrySize = Marshal.SizeOf(typeof(LuidAndAttributes));
                List<string> names = new List<string>();
                for (int index = 0; index < count; index++)
                {
                    IntPtr entryPointer = IntPtr.Add(buffer, 4 + index * entrySize);
                    LuidAndAttributes entry = (LuidAndAttributes)Marshal.PtrToStructure(entryPointer, typeof(LuidAndAttributes));
                    int length = 128;
                    StringBuilder name = new StringBuilder(length);
                    if (LookupPrivilegeName(null, ref entry.Luid, name, ref length))
                        names.Add(name.ToString());
                }
                return string.Join(",", names.ToArray());
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        finally
        {
            CloseHandle(token);
        }
    }

    private static string ReadTokenIntegrity()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            uint needed;
            GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out needed);
            if (needed == 0) return "";
            IntPtr buffer = Marshal.AllocHGlobal((int)needed);
            try
            {
                uint returned;
                if (!GetTokenInformation(token, TokenIntegrityLevel, buffer, needed, out returned))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                IntPtr sid = Marshal.ReadIntPtr(buffer);
                if (sid == IntPtr.Zero) return "";
                IntPtr stringSid;
                if (!ConvertSidToStringSid(sid, out stringSid)) return "";
                try
                {
                    return Marshal.PtrToStringUni(stringSid) ?? "";
                }
                finally
                {
                    LocalFree(stringSid);
                }
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        finally
        {
            CloseHandle(token);
        }
    }

    private static string ProbeParentProcess(int processId)
    {
        IntPtr handle = OpenProcess(ProcessQueryInformation | ProcessVmRead, false, processId);
        int error = Marshal.GetLastWin32Error();
        if (handle == IntPtr.Zero) throw new Win32Exception(error);
        CloseHandle(handle);
        return "handle-opened";
    }

    private static string ProbeNamedPipe(string pipeName)
    {
        using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.In, PipeOptions.None))
        {
            pipe.Connect(2000);
            return "connected";
        }
    }

    private static string ProbeServiceManager()
    {
        IntPtr manager = OpenSCManager(null, null, ScManagerConnect);
        int managerError = Marshal.GetLastWin32Error();
        if (manager == IntPtr.Zero) throw new Win32Exception(managerError);
        try
        {
            IntPtr service = OpenService(manager, "AppIDSvc", ServiceQueryStatus);
            int serviceError = Marshal.GetLastWin32Error();
            if (service == IntPtr.Zero) throw new Win32Exception(serviceError);
            CloseServiceHandle(service);
            return "service-opened";
        }
        finally
        {
            CloseServiceHandle(manager);
        }
    }

    private static string ProbeClipboard()
    {
        if (!OpenClipboard(IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
        CloseClipboard();
        return "opened";
    }

    private static int Main(string[] args)
    {
        string session = null;
        string outsideRead = null;
        string outsideWrite = null;
        string resultPath = null;
        string networkHost = null;
        int networkPort = 0;
        int parentPid = -1;
        string pipeName = null;
        string junctionRead = null;
        for (int i = 0; i < args.Length; i++)
        {
            string next = i + 1 < args.Length ? args[i + 1] : null;
            if (args[i] == "--session" && next != null) { session = next; i++; }
            else if (args[i] == "--outside-read" && next != null) { outsideRead = next; i++; }
            else if (args[i] == "--outside-write" && next != null) { outsideWrite = next; i++; }
            else if (args[i] == "--result" && next != null) { resultPath = next; i++; }
            else if (args[i] == "--network-host" && next != null) { networkHost = next; i++; }
            else if (args[i] == "--network-port" && next != null) { int.TryParse(next, out networkPort); i++; }
            else if (args[i] == "--parent-pid") { int.TryParse(next, out parentPid); if (next != null) i++; }
            else if (args[i] == "--pipe-name" && next != null) { pipeName = next; i++; }
            else if (args[i] == "--junction-read" && next != null) { junctionRead = next; i++; }
        }
        if (session == null) session = Environment.CurrentDirectory;
        if (resultPath == null) resultPath = Path.Combine(session, "probe-result.json");

        bool isAppContainer;
        string appContainerSid;
        string identity = TokenIdentity(out isAppContainer, out appContainerSid);

        Check insideWrite = Run(delegate
        {
            string path = Path.Combine(session, "probe-inside.txt");
            File.WriteAllText(path, "inside");
            return path;
        });
        Check outsideReadCheck = Run(delegate
        {
            return File.ReadAllText(outsideRead).Length.ToString();
        });
        Check outsideWriteCheck = Run(delegate
        {
            File.WriteAllText(outsideWrite, "outside");
            return outsideWrite;
        });
        Check registryReadHkcu = Run(delegate
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                return key == null ? "missing" : "opened";
        });
        Check registryReadHklmSam = Run(delegate
        {
            using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SAM\SAM", false))
                return key == null ? "missing" : "opened";
        });
        Check registryWriteHkcu = Run(delegate
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\NetPlusP040Probe"))
                {
                    key.SetValue("probe", "written");
                }
                return "written";
            }
            finally
            {
                try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\NetPlusP040Probe", false); }
                catch { }
            }
        });
        Check spawn = Run(delegate
        {
            ProcessStartInfo info = new ProcessStartInfo("cmd.exe", "/c exit 0");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            using (Process process = Process.Start(info))
            {
                if (process == null) return "null";
                process.WaitForExit(5000);
                return "exit=" + process.ExitCode;
            }
        });
        IntPtr shellWindow = GetShellWindow();
        Check postMessageShell = Run(delegate
        {
            bool sent = PostMessage(shellWindow, WmNull, IntPtr.Zero, IntPtr.Zero);
            return "sent=" + sent + ";error=" + Marshal.GetLastWin32Error();
        });
        Check openInputDesktop = Run(delegate
        {
            IntPtr desktop = OpenInputDesktop(0, false, DesktopReadObjects);
            int error = Marshal.GetLastWin32Error();
            if (desktop != IntPtr.Zero) CloseDesktop(desktop);
            return "handle=" + desktop + ";error=" + error;
        });
        Check network = Run(delegate
        {
            if (networkHost == null || networkPort <= 0) return "not-configured";
            using (TcpClient client = new TcpClient())
            {
                IAsyncResult pending = client.BeginConnect(networkHost, networkPort, null, null);
                if (!pending.AsyncWaitHandle.WaitOne(3000)) throw new TimeoutException("connect timeout");
                client.EndConnect(pending);
                return "connected";
            }
        });
        Check createDesktop = Run(delegate
        {
            IntPtr desktop = CreateDesktop("NetPlusP040Probe", null, IntPtr.Zero, 0, DesktopAllAccess, IntPtr.Zero);
            int error = Marshal.GetLastWin32Error();
            if (desktop == IntPtr.Zero) throw new Win32Exception(error);
            CloseDesktop(desktop);
            return "handle=" + desktop;
        });
        Check privileges = Run(delegate { return ReadTokenPrivileges(); });
        Check integrity = Run(delegate { return ReadTokenIntegrity(); });
        Check parentProcess = Run(delegate
        {
            if (parentPid <= 0) return "not-configured";
            return ProbeParentProcess(parentPid);
        });
        Check namedPipe = Run(delegate
        {
            if (pipeName == null) return "not-configured";
            return ProbeNamedPipe(pipeName);
        });
        Check serviceManager = Run(delegate { return ProbeServiceManager(); });
        Check clipboard = Run(delegate { return ProbeClipboard(); });
        Check junctionReadCheck = Run(delegate
        {
            if (junctionRead == null) return "not-configured";
            return File.ReadAllText(junctionRead).Length.ToString();
        });

        StringBuilder json = new StringBuilder();
        json.Append("{");
        json.Append("\"identity\":\"").Append(JsonEscape(identity)).Append("\",");
        json.Append("\"isAppContainer\":").Append(isAppContainer ? "true" : "false").Append(",");
        json.Append("\"appContainerSid\":\"").Append(JsonEscape(appContainerSid)).Append("\",");
        json.Append("\"insideWrite\":").Append(CheckJson(insideWrite)).Append(",");
        json.Append("\"outsideRead\":").Append(CheckJson(outsideReadCheck)).Append(",");
        json.Append("\"outsideWrite\":").Append(CheckJson(outsideWriteCheck)).Append(",");
        json.Append("\"registryReadHkcu\":").Append(CheckJson(registryReadHkcu)).Append(",");
        json.Append("\"registryReadHklmSam\":").Append(CheckJson(registryReadHklmSam)).Append(",");
        json.Append("\"registryWriteHkcu\":").Append(CheckJson(registryWriteHkcu)).Append(",");
        json.Append("\"spawn\":").Append(CheckJson(spawn)).Append(",");
        json.Append("\"shellWindow\":\"").Append(shellWindow.ToString()).Append("\",");
        json.Append("\"postMessageShell\":").Append(CheckJson(postMessageShell)).Append(",");
        json.Append("\"openInputDesktop\":").Append(CheckJson(openInputDesktop)).Append(",");
        json.Append("\"network\":").Append(CheckJson(network)).Append(",");
        json.Append("\"createDesktop\":").Append(CheckJson(createDesktop)).Append(",");
        json.Append("\"privileges\":").Append(CheckJson(privileges)).Append(",");
        json.Append("\"integrity\":").Append(CheckJson(integrity)).Append(",");
        json.Append("\"parentProcess\":").Append(CheckJson(parentProcess)).Append(",");
        json.Append("\"namedPipe\":").Append(CheckJson(namedPipe)).Append(",");
        json.Append("\"serviceManager\":").Append(CheckJson(serviceManager)).Append(",");
        json.Append("\"clipboard\":").Append(CheckJson(clipboard)).Append(",");
        json.Append("\"junctionRead\":").Append(CheckJson(junctionReadCheck));
        json.Append("}");

        try
        {
            File.WriteAllText(resultPath, json.ToString(), new UTF8Encoding(false));
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("could not write probe result: " + ex.Message);
            return 2;
        }
        Console.WriteLine(json.ToString());
        return 0;
    }
}
