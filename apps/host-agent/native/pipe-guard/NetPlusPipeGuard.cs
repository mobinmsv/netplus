using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading.Tasks;

// NetPlus worker pipe guard.
//
// Node/libuv cannot set a named-pipe DACL. This helper runs in the user session,
// creates the public pipe with an explicit SDDL (SYSTEM + the session user only)
// and proxies bytes to the worker's private internal pipe. A local process that
// is not the session user cannot open the public pipe at all; the end-to-end
// HMAC/secure channel still authenticates the supervisor.
internal static class Program
{
    private static string StripPipePrefix(string value)
    {
        const string prefix = @"\\.\pipe\";
        if (value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return value.Substring(prefix.Length);
        throw new ArgumentException("pipe name must start with \\\\.\\pipe\\");
    }

    private static NamedPipeServerStream CreateServer(string name, SecurityIdentifier userSid)
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(true, false);
        var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null);
        // Clients need read/write only; FullControl would also grant WRITE_DAC
        // and pipe-instance creation.
        security.AddAccessRule(new PipeAccessRule(system, PipeAccessRights.ReadWrite, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(userSid, PipeAccessRights.ReadWrite, AccessControlType.Allow));
        // A remote token that authenticates as this user still carries Network;
        // deny it explicitly (NamedPipeServerStream does not expose
        // PIPE_REJECT_REMOTE_CLIENTS).
        var network = new SecurityIdentifier(WellKnownSidType.NetworkSid, null);
        var anonymous = new SecurityIdentifier(WellKnownSidType.AnonymousSid, null);
        security.AddAccessRule(new PipeAccessRule(network, PipeAccessRights.FullControl, AccessControlType.Deny));
        security.AddAccessRule(new PipeAccessRule(anonymous, PipeAccessRights.FullControl, AccessControlType.Deny));
        return new NamedPipeServerStream(
            name,
            PipeDirection.InOut,
            1,
            PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous | PipeOptions.WriteThrough,
            64 * 1024,
            64 * 1024,
            security);
    }

    private static async Task ProxyAsync(NamedPipeServerStream server, string internalName)
    {
        using (var worker = new NamedPipeClientStream(".", internalName, PipeDirection.InOut, PipeOptions.Asynchronous))
        {
            worker.Connect(5000);
            var outward = server.CopyToAsync(worker);
            var inward = worker.CopyToAsync(server);
            await Task.WhenAny(outward, inward).ConfigureAwait(false);
        }
    }

    private static int Main(string[] args)
    {
        string publicName = null, internalName = null, sid = null, aclReport = null;
        int parentPid = 0;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--public": publicName = args[++i]; break;
                case "--internal": internalName = args[++i]; break;
                case "--sid": sid = args[++i]; break;
                case "--parent": parentPid = int.Parse(args[++i]); break;
                case "--acl-report": aclReport = args[++i]; break;
                default: return 2;
            }
        }
        if (string.IsNullOrEmpty(publicName) || string.IsNullOrEmpty(internalName) || string.IsNullOrEmpty(sid) || parentPid <= 0) return 2;

        try
        {
            var userSid = new SecurityIdentifier(sid);
            var publicShort = StripPipePrefix(publicName);
            var internalShort = StripPipePrefix(internalName);
            if (parentPid > 0)
            {
                Task.Run(() =>
                {
                    try
                    {
                        Process.GetProcessById(parentPid).WaitForExit();
                    }
                    catch
                    {
                        /* parent already gone */
                    }
                    Environment.Exit(0);
                });
            }
            var reported = false;
            while (true)
            {
                using (var server = CreateServer(publicShort, userSid))
                {
                    if (!reported && !string.IsNullOrEmpty(aclReport))
                    {
                        try
                        {
                            var security = server.GetAccessControl();
                            File.WriteAllText(aclReport, security.GetSecurityDescriptorSddlForm(AccessControlSections.Access));
                            reported = true;
                        }
                        catch
                        {
                            /* diagnostics only */
                        }
                    }
                    server.WaitForConnection();
                    try
                    {
                        ProxyAsync(server, internalShort).GetAwaiter().GetResult();
                    }
                    catch
                    {
                        /* client/worker disconnected; accept the next supervisor */
                    }
                    // Sever the public client explicitly. Dispose alone can
                    // leave the peer waiting on some Windows pipe builds.
                    try
                    {
                        server.Disconnect();
                    }
                    catch
                    {
                        /* already disconnected */
                    }
                }
            }
        }
        catch
        {
            return 1;
        }
    }
}
