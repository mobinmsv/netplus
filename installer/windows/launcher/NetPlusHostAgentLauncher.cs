// NetPlus Host Agent launcher (net48-era C# 5, compiled by build-installers.ps1).
//
// Replaces the PowerShell Start Menu shortcuts for host onboarding:
//   NetPlusHostAgent.exe              guided enrollment / start-stop window
//   NetPlusHostAgent.exe --autostart  silently start an enrolled agent at logon
//   NetPlusHostAgent.exe --stop       stop the per-user agent process tree
//
// The launcher only starts the bundled agent entrypoint with the bundled Node
// runtime; it never stores a Windows password and uses the same per-user config
// path (%LOCALAPPDATA%\NetPlus\agent\agent.json) and DPAPI-protected key as the
// CLI. Enrollment is one-click browser pairing; no token is typed.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace NetPlusHostAgent
{
    internal static class Paths
    {
        public static string RootDir
        {
            get
            {
                string location = System.Reflection.Assembly.GetExecutingAssembly().Location;
                return Path.GetDirectoryName(location).TrimEnd('\\');
            }
        }
        public static string ExePath { get { return System.Reflection.Assembly.GetExecutingAssembly().Location; } }
        public static string NodeExe { get { return Path.Combine(RootDir, @"runtime\node\node.exe"); } }
        public static string AgentDir { get { return Path.Combine(RootDir, "host-agent"); } }
        public static string AgentEntry { get { return Path.Combine(AgentDir, @"dist\index.js"); } }
        public static string LocalRoot { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NetPlus"); } }
        public static string StateDir { get { return Path.Combine(LocalRoot, "agent"); } }
        public static string LogDir { get { return Path.Combine(LocalRoot, "logs"); } }
        public static string ConfigPath { get { return Path.Combine(StateDir, "agent.json"); } }
        public static string PidPath { get { return Path.Combine(StateDir, "agent.pid"); } }
        public static string PairingUrlPath { get { return ConfigPath + ".pairing-url"; } }
        public static string ManifestPath { get { return Path.Combine(RootDir, "install-manifest.json"); } }
    }

    internal static class AgentControl
    {
        public static bool IsEnrolled()
        {
            return File.Exists(Paths.ConfigPath);
        }

        private static string ReadJsonString(string path, string key)
        {
            try
            {
                if (!File.Exists(path)) return null;
                string text = File.ReadAllText(path);
                Match match = Regex.Match(text, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]*)\"");
                return match.Success ? match.Groups[1].Value : null;
            }
            catch
            {
                return null;
            }
        }

        public static string ConfigServer() { return ReadJsonString(Paths.ConfigPath, "server"); }
        public static string ConfigName() { return ReadJsonString(Paths.ConfigPath, "name"); }
        public static string ManifestServer() { return ReadJsonString(Paths.ManifestPath, "publicOrigin"); }

        public static int ReadPid()
        {
            try
            {
                if (!File.Exists(Paths.PidPath)) return 0;
                int pid;
                return int.TryParse(File.ReadAllText(Paths.PidPath).Trim(), out pid) ? pid : 0;
            }
            catch
            {
                return 0;
            }
        }

        public static bool IsRunning()
        {
            int pid = ReadPid();
            if (pid <= 0) return false;
            try
            {
                Process process = Process.GetProcessById(pid);
                return process != null && !process.HasExited;
            }
            catch
            {
                return false;
            }
        }

        private static string QuoteArg(string value)
        {
            return "\"" + (value ?? string.Empty).Replace("\"", string.Empty) + "\"";
        }

        public static int StartAgent(string serverUrl, string name, bool pair)
        {
            if (!File.Exists(Paths.NodeExe)) throw new Exception("Node runtime not found: " + Paths.NodeExe);
            if (!File.Exists(Paths.AgentEntry)) throw new Exception("Host agent entry point not found: " + Paths.AgentEntry);
            Directory.CreateDirectory(Paths.StateDir);
            Directory.CreateDirectory(Paths.LogDir);

            string configArg = QuoteArg(Paths.ConfigPath);
            string arguments;
            string effectiveServer = serverUrl;
            if (pair)
            {
                if (string.IsNullOrEmpty(effectiveServer)) throw new Exception("Server URL is required for enrollment.");
                arguments = "dist/index.js --pair --server " + QuoteArg(effectiveServer) + " --name " + QuoteArg(name) +
                            " --config " + configArg + " --isolation off";
            }
            else
            {
                effectiveServer = ConfigServer();
                arguments = "dist/index.js --config " + configArg + " --isolation off";
            }
            bool allowHttp = false;
            Uri parsed;
            if (!string.IsNullOrEmpty(effectiveServer) && Uri.TryCreate(effectiveServer, UriKind.Absolute, out parsed) && parsed.Scheme == "http")
            {
                allowHttp = true;
            }
            if (allowHttp) arguments += " --allow-http";

            string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            string logFile = Path.Combine(Paths.LogDir, "agent-" + stamp + ".log");
            string command = "\"" + Paths.NodeExe + "\" " + arguments + " >> " + QuoteArg(logFile) + " 2>&1";
            ProcessStartInfo startInfo = new ProcessStartInfo("cmd.exe", "/c \"" + command + "\"");
            startInfo.WorkingDirectory = Paths.AgentDir;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            startInfo.WindowStyle = ProcessWindowStyle.Hidden;
            string caddyRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                @"NetPlus\caddy-data\pki\authorities\local\root.crt");
            if (File.Exists(caddyRoot)) startInfo.EnvironmentVariables["NODE_EXTRA_CA_CERTS"] = caddyRoot;

            Process process = Process.Start(startInfo);
            if (process == null) throw new Exception("Could not start the host agent process.");
            File.WriteAllText(Paths.PidPath, process.Id.ToString());
            return process.Id;
        }

        public static void StopAgent()
        {
            int pid = ReadPid();
            if (pid > 0)
            {
                try
                {
                    ProcessStartInfo kill = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
                    kill.UseShellExecute = false;
                    kill.CreateNoWindow = true;
                    kill.WindowStyle = ProcessWindowStyle.Hidden;
                    Process killer = Process.Start(kill);
                    if (killer != null) killer.WaitForExit(8000);
                }
                catch
                {
                    // Process may already be gone.
                }
            }
            try { if (File.Exists(Paths.PidPath)) File.Delete(Paths.PidPath); } catch { }
        }

        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValue = "NetPlusHostAgent";
        private const string TaskName = "NetPlusHostAgent";
        private const string LegacyShortcutName = "NetPlus Host Agent.lnk";

        private static int RunSchtasks(string arguments, bool elevate)
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo("schtasks.exe", arguments);
                info.WindowStyle = ProcessWindowStyle.Hidden;
                if (elevate)
                {
                    info.UseShellExecute = true;
                    info.Verb = "runas";
                }
                else
                {
                    info.UseShellExecute = false;
                    info.CreateNoWindow = true;
                }
                Process process = Process.Start(info);
                if (process == null) return 1;
                if (!process.WaitForExit(30000))
                {
                    try { process.Kill(); } catch { }
                    return 1;
                }
                return process.ExitCode;
            }
            catch
            {
                return 1;
            }
        }

        private static bool HasLegacyRunValue()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey, false))
                {
                    return key != null && key.GetValue(RunValue) != null;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string LegacyShortcutPath()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), LegacyShortcutName);
        }

        private static bool HasLegacyShortcut()
        {
            try { return File.Exists(LegacyShortcutPath()); } catch { return false; }
        }

        private static void RemoveLegacyAutostart()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (key != null && key.GetValue(RunValue) != null) key.DeleteValue(RunValue, false);
                }
            }
            catch
            {
                // The scheduled task is authoritative; stale legacy values are harmless.
            }
            try
            {
                string shortcut = LegacyShortcutPath();
                if (File.Exists(shortcut)) File.Delete(shortcut);
            }
            catch
            {
            }
        }

        public static bool HasScheduledTask()
        {
            return RunSchtasks("/Query /TN \"" + TaskName + "\"", false) == 0;
        }

        public static bool IsAutostartEnabled()
        {
            return HasScheduledTask() || HasLegacyRunValue() || HasLegacyShortcut();
        }

        public static bool SetAutostart(bool enabled)
        {
            RemoveLegacyAutostart();
            if (enabled)
            {
                string user = System.Security.Principal.WindowsIdentity.GetCurrent().Name;
                string arguments = "/Create /TN \"" + TaskName + "\" /TR \"\\\"" + Paths.ExePath +
                    "\\\" --autostart\" /SC ONLOGON /RL HIGHEST /RU \"" + user + "\" /IT /F";
                int code = RunSchtasks(arguments, false);
                if (code != 0) code = RunSchtasks(arguments, true);
                return code == 0 && HasScheduledTask();
            }
            RunSchtasks("/Delete /TN \"" + TaskName + "\" /F", false);
            if (HasScheduledTask()) RunSchtasks("/Delete /TN \"" + TaskName + "\" /F", true);
            return !HasScheduledTask();
        }

        public static void OpenUrl(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
                // Ignore shell-open failures; the URL stays visible in the text box.
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private readonly Label titleLabel = new Label();
        private readonly Label subtitleLabel = new Label();
        private readonly Label serverCaption = new Label();
        private readonly TextBox serverBox = new TextBox();
        private readonly Label nameCaption = new Label();
        private readonly TextBox nameBox = new TextBox();
        private readonly Button primaryButton = new Button();
        private readonly Button stopButton = new Button();
        private readonly Button portalButton = new Button();
        private readonly LinkLabel pairingLink = new LinkLabel();
        private readonly LinkLabel logsLink = new LinkLabel();
        private readonly CheckBox autostartCheck = new CheckBox();
        private readonly Label statusLabel = new Label();
        private readonly Timer timer = new Timer();
        private bool pendingPairing = false;
        private int pendingPid = 0;
        private bool wasEnrolled = false;
        private bool updatingAutostart = false;
        private bool attemptedAutostartMigration = false;
        private string pairingUrl = null;

        public MainForm()
        {
            Text = "NetPlus Host Agent";
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(640, 430);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            Font = new Font("Segoe UI", 9F);

            titleLabel.Text = "عامل میزبان نت‌پلاس";
            titleLabel.Font = new Font("Segoe UI", 13F, FontStyle.Bold);
            titleLabel.AutoSize = true;
            titleLabel.Location = new Point(24, 18);

            subtitleLabel.Text = "این رایانه را بدون دستور خط فرمان به نت‌پلاس اضافه کنید. پس از تأیید در مرورگر، برنامه‌ها خودکار کشف می‌شوند.";
            subtitleLabel.ForeColor = Color.FromArgb(90, 98, 112);
            subtitleLabel.Location = new Point(24, 52);
            subtitleLabel.Size = new Size(510, 40);

            serverCaption.Text = "نشانی سرور نت‌پلاس";
            serverCaption.AutoSize = true;
            serverCaption.Location = new Point(24, 100);
            serverBox.Location = new Point(24, 122);
            serverBox.Size = new Size(510, 26);
            serverBox.RightToLeft = RightToLeft.No;
            serverBox.TextAlign = HorizontalAlignment.Left;

            nameCaption.Text = "نام نمایشی این رایانه";
            nameCaption.AutoSize = true;
            nameCaption.Location = new Point(24, 160);
            nameBox.Location = new Point(24, 182);
            nameBox.Size = new Size(510, 26);
            nameBox.RightToLeft = RightToLeft.No;
            nameBox.TextAlign = HorizontalAlignment.Left;

            primaryButton.Location = new Point(24, 226);
            primaryButton.Size = new Size(510, 38);
            primaryButton.Click += delegate { OnPrimary(); };

            stopButton.Text = "توقف عامل";
            stopButton.Location = new Point(24, 274);
            stopButton.Size = new Size(160, 32);
            stopButton.Click += delegate { StopAndRefresh(); };

            portalButton.Text = "باز کردن پرتال";
            portalButton.Location = new Point(196, 274);
            portalButton.Size = new Size(160, 32);
            portalButton.Click += delegate { OpenPortal(); };

            autostartCheck.Text = "اجرای خودکار هنگام ورود به ویندوز با دسترسی Administrator (Scheduled Task)";
            autostartCheck.Location = new Point(372, 278);
            autostartCheck.AutoSize = true;
            autostartCheck.Checked = true;
            autostartCheck.CheckedChanged += delegate
            {
                if (updatingAutostart) return;
                if (!AgentControl.SetAutostart(autostartCheck.Checked))
                {
                    updatingAutostart = true;
                    autostartCheck.Checked = !autostartCheck.Checked;
                    updatingAutostart = false;
                    MessageBox.Show(this,
                        "ثبت اجرای خودکار با دسترسی Administrator انجام نشد. تأیید دسترسی مدیر (UAC) لازم است.",
                        "NetPlus Host Agent", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            };

            pairingLink.Text = "باز کردن صفحه‌ی تأیید در مرورگر";
            pairingLink.AutoSize = true;
            pairingLink.Visible = false;
            pairingLink.Location = new Point(24, 320);
            pairingLink.LinkClicked += delegate
            {
                if (!string.IsNullOrEmpty(pairingUrl)) AgentControl.OpenUrl(pairingUrl);
            };

            logsLink.Text = "نمایش پوشه‌ی گزارش‌ها";
            logsLink.AutoSize = true;
            logsLink.Location = new Point(24, 320);
            logsLink.LinkClicked += delegate
            {
                try
                {
                    Directory.CreateDirectory(Paths.LogDir);
                    Process.Start(new ProcessStartInfo("explorer.exe", "\"" + Paths.LogDir + "\"") { UseShellExecute = true });
                }
                catch { }
            };

            statusLabel.Location = new Point(24, 352);
            statusLabel.Size = new Size(510, 54);
            statusLabel.ForeColor = Color.FromArgb(40, 80, 160);

            Controls.AddRange(new Control[]
            {
                titleLabel, subtitleLabel, serverCaption, serverBox, nameCaption, nameBox,
                primaryButton, stopButton, portalButton, autostartCheck, pairingLink, logsLink, statusLabel
            });

            string manifestServer = AgentControl.ManifestServer();
            serverBox.Text = !string.IsNullOrEmpty(manifestServer) ? manifestServer.TrimEnd('/') : "http://127.0.0.1:8080";
            nameBox.Text = Environment.MachineName;
            updatingAutostart = true;
            autostartCheck.Checked = AgentControl.IsAutostartEnabled();
            if (!AgentControl.IsAutostartEnabled()) autostartCheck.Checked = true;
            wasEnrolled = AgentControl.IsEnrolled();
            if (wasEnrolled) autostartCheck.Checked = AgentControl.IsAutostartEnabled();
            updatingAutostart = false;

            timer.Interval = 1200;
            timer.Tick += delegate { RefreshState(); };
            timer.Start();
            RefreshState();
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            timer.Stop();
            base.OnFormClosed(e);
        }

        private void StopAndRefresh()
        {
            AgentControl.StopAgent();
            pendingPairing = false;
            pendingPid = 0;
            RefreshState();
        }

        private void OnPrimary()
        {
            try
            {
                if (AgentControl.IsEnrolled())
                {
                    AgentControl.StartAgent(null, null, false);
                    statusLabel.Text = "عامل در این نشست ویندوز شروع شد.";
                    statusLabel.ForeColor = Color.FromArgb(30, 120, 70);
                    RefreshState();
                    return;
                }
                string url = serverBox.Text.Trim();
                string name = nameBox.Text.Trim();
                Uri parsed;
                if (!Uri.TryCreate(url, UriKind.Absolute, out parsed) || (parsed.Scheme != "http" && parsed.Scheme != "https"))
                {
                    MessageBox.Show(this, "نشانی سرور باید با http:// یا https:// شروع شود.", "نشانی نامعتبر",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
                if (string.IsNullOrEmpty(name)) name = Environment.MachineName;
                if (parsed.Scheme == "http" && parsed.Host != "localhost" && parsed.Host != "127.0.0.1" && parsed.Host != "::1")
                {
                    DialogResult confirm = MessageBox.Show(this,
                        "اتصال به نشانی غیرامن (HTTP) فقط برای شبکه‌ی داخلی یا آزمایشی مناسب است. ادامه می‌دهید؟",
                        "هشدار اتصال", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                    if (confirm != DialogResult.Yes) return;
                }
                pendingPid = AgentControl.StartAgent(url.TrimEnd('/'), name, true);
                pendingPairing = true;
                pairingUrl = null;
                statusLabel.Text = "در حال ساخت درخواست اتصال و باز کردن مرورگر…";
                statusLabel.ForeColor = Color.FromArgb(40, 80, 160);
                RefreshState();
            }
            catch (Exception ex)
            {
                pendingPairing = false;
                MessageBox.Show(this, ex.Message, "خطا در راه‌اندازی عامل", MessageBoxButtons.OK, MessageBoxIcon.Error);
                RefreshState();
            }
        }

        private void OpenPortal()
        {
            string url = AgentControl.IsEnrolled() ? AgentControl.ConfigServer() : serverBox.Text.Trim();
            if (string.IsNullOrEmpty(url) || !url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            {
                url = serverBox.Text.Trim();
            }
            AgentControl.OpenUrl(url);
        }

        private void RefreshState()
        {
            if (!attemptedAutostartMigration && AgentControl.IsEnrolled() && AgentControl.IsAutostartEnabled() && !AgentControl.HasScheduledTask())
            {
                attemptedAutostartMigration = true;
                AgentControl.SetAutostart(true);
            }
            bool enrolled = AgentControl.IsEnrolled();
            bool running = AgentControl.IsRunning();

            if (enrolled && !wasEnrolled)
            {
                wasEnrolled = true;
                pendingPairing = false;
                if (autostartCheck.Checked) AgentControl.SetAutostart(true);
                statusLabel.Text = "رایانه با موفقیت ثبت شد. عامل در حال اجرا است؛ برنامه‌ها خودکار کشف می‌شوند.";
                statusLabel.ForeColor = Color.FromArgb(30, 120, 70);
            }

            if (enrolled)
            {
                string configServer = AgentControl.ConfigServer();
                string configName = AgentControl.ConfigName();
                if (!string.IsNullOrEmpty(configServer)) serverBox.Text = configServer;
                if (!string.IsNullOrEmpty(configName)) nameBox.Text = configName;
                serverBox.ReadOnly = true;
                nameBox.ReadOnly = true;
                serverCaption.Text = "نشانی سرور نت‌پلاس (ثبت‌شده)";
                nameCaption.Text = "نام نمایشی این رایانه (ثبت‌شده)";
                primaryButton.Text = running ? "عامل در حال اجرا است" : "شروع عامل";
                primaryButton.Enabled = !running;
                stopButton.Enabled = running;
                stopButton.Visible = true;
                portalButton.Visible = true;
                pairingLink.Visible = false;
                logsLink.Location = new Point(24, 320);
                if (!string.IsNullOrEmpty(statusLabel.Text) && !running && statusLabel.ForeColor == Color.FromArgb(30, 120, 70))
                {
                    // keep the last success message visible when the user just stopped it deliberately
                }
                if (!running && (string.IsNullOrEmpty(statusLabel.Text) || statusLabel.Text.StartsWith("در انتظار") || statusLabel.Text.StartsWith("در حال")))
                {
                    statusLabel.Text = "این رایانه ثبت شده است ولی عامل در حال حاضر متوقف است.";
                    statusLabel.ForeColor = Color.FromArgb(150, 100, 20);
                }
                if (running && (string.IsNullOrEmpty(statusLabel.Text) || statusLabel.Text.StartsWith("این رایانه ثبت شده است ولی")))
                {
                    statusLabel.Text = "عامل در حال اجرا است.";
                    statusLabel.ForeColor = Color.FromArgb(30, 120, 70);
                }
            }
            else
            {
                if (!pendingPairing)
                {
                    serverBox.ReadOnly = false;
                    nameBox.ReadOnly = false;
                    serverCaption.Text = "نشانی سرور نت‌پلاس";
                    nameCaption.Text = "نام نمایشی این رایانه";
                    primaryButton.Text = "افزودن این رایانه و باز کردن مرورگر";
                    primaryButton.Enabled = true;
                    stopButton.Enabled = false;
                    stopButton.Visible = false;
                    portalButton.Visible = true;
                    pairingLink.Visible = false;
                    logsLink.Location = new Point(24, 320);
                }
                else
                {
                    serverBox.ReadOnly = true;
                    nameBox.ReadOnly = true;
                    primaryButton.Text = "در انتظار تأیید در مرورگر…";
                    primaryButton.Enabled = false;
                    stopButton.Enabled = true;
                    stopButton.Visible = true;
                    portalButton.Visible = false;
                    logsLink.Location = new Point(24, 342);
                    try
                    {
                        if (File.Exists(Paths.PairingUrlPath))
                        {
                            string url = File.ReadAllText(Paths.PairingUrlPath).Trim();
                            if (url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
                            {
                                pairingUrl = url;
                                pairingLink.Visible = true;
                                logsLink.Location = new Point(24, 342);
                            }
                        }
                    }
                    catch { }
                    if (pendingPid > 0 && !running)
                    {
                        pendingPairing = false;
                        pendingPid = 0;
                        pairingLink.Visible = false;
                        logsLink.Location = new Point(24, 320);
                        statusLabel.Text = "فرایند عامل پیش از تأیید متوقف شد. گزارش‌ها را بررسی کنید یا دوباره تلاش کنید.";
                        statusLabel.ForeColor = Color.FromArgb(170, 50, 50);
                        RefreshState();
                    }
                }
            }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool autostart = Array.IndexOf(args, "--autostart") >= 0;
            bool stop = Array.IndexOf(args, "--stop") >= 0;
            try
            {
                if (stop)
                {
                    AgentControl.StopAgent();
                    return 0;
                }
                if (autostart)
                {
                    if (AgentControl.IsEnrolled() && !AgentControl.IsRunning())
                    {
                        AgentControl.StartAgent(null, null, false);
                    }
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm());
                return 0;
            }
            catch (Exception ex)
            {
                if (!autostart && !stop)
                {
                    MessageBox.Show(ex.Message, "NetPlus Host Agent", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                return 1;
            }
        }
    }
}
