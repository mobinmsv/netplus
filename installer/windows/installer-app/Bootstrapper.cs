using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyTitle("NetPlus Setup")]
[assembly: AssemblyDescription("NetPlus custom installer")]
[assembly: AssemblyCompany("NetPlus")]
[assembly: AssemblyProduct("NetPlus")]
[assembly: AssemblyVersion("0.1.0.6")]
[assembly: AssemblyFileVersion("0.1.0.6")]
[assembly: AssemblyInformationalVersion("0.1.0-beta.6")]

namespace NetPlusSetup
{
    internal static class Program
    {
        private const string ResourceName = "setup-payload.zip";
        private const string MarkerName = "payload-ready.txt";

        [STAThread]
        private static int Main(string[] args)
        {
            string tempRoot = Path.Combine(Path.GetTempPath(), "NetPlusSetup-" + GetVersion());
            try
            {
                string exePath = Path.Combine(tempRoot, "NetPlusInstaller.exe");
                string markerPath = Path.Combine(tempRoot, MarkerName);
                string expectedMarker = GetMarker();
                if (!File.Exists(exePath) || !File.Exists(markerPath) || File.ReadAllText(markerPath).Trim() != expectedMarker)
                {
                    if (Directory.Exists(tempRoot))
                    {
                        try { Directory.Delete(tempRoot, true); } catch { }
                    }
                    Directory.CreateDirectory(tempRoot);
                    string zipPath = Path.Combine(Path.GetTempPath(), "netplus-setup-" + Guid.NewGuid().ToString("N") + ".zip");
                    try
                    {
                        using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
                        {
                            if (input == null) throw new InvalidOperationException("Embedded setup payload was not found.");
                            using (FileStream output = new FileStream(zipPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                            {
                                input.CopyTo(output, 1024 * 1024);
                            }
                        }
                        // Windows tar (bsdtar) handles long node_modules paths and
                        // extracts the archive reliably, unlike .NET Framework ZipFile.
                        string tarExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "tar.exe");
                        ProcessStartInfo extract = new ProcessStartInfo();
                        extract.FileName = tarExe;
                        extract.Arguments = "-xf \"" + zipPath + "\" -C \"" + tempRoot + "\"";
                        extract.UseShellExecute = false;
                        extract.CreateNoWindow = true;
                        extract.WindowStyle = ProcessWindowStyle.Hidden;
                        using (Process process = Process.Start(extract))
                        {
                            if (process == null) throw new InvalidOperationException("Could not start the extractor.");
                            process.WaitForExit();
                            if (process.ExitCode != 0) throw new InvalidOperationException("Payload extraction failed with exit code " + process.ExitCode + ".");
                        }
                        File.WriteAllText(markerPath, expectedMarker);
                    }
                    finally
                    {
                        try { if (File.Exists(zipPath)) File.Delete(zipPath); } catch { }
                    }
                }
                // The installer is launched elevated via the application manifest.
                ProcessStartInfo start = new ProcessStartInfo();
                start.FileName = exePath;
                start.WorkingDirectory = tempRoot;
                start.UseShellExecute = true;
                Process.Start(start);
                return 0;
            }
            catch (Exception error)
            {
                try
                {
                    if (Directory.Exists(tempRoot))
                    {
                        try { Directory.Delete(tempRoot, true); } catch { }
                    }
                    string message = error.Message.Replace("'", "''");
                    ProcessStartInfo info = new ProcessStartInfo();
                    info.FileName = "powershell.exe";
                    info.Arguments = "-NoLogo -NoProfile -WindowStyle Hidden -Command \"Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('" + message + "','NetPlus Setup')\"";
                    info.CreateNoWindow = true;
                    info.UseShellExecute = false;
                    Process.Start(info);
                }
                catch { }
                return 1;
            }
        }

        private static string GetVersion()
        {
            Version version = Assembly.GetExecutingAssembly().GetName().Version;
            return version == null ? "0.1.0" : version.ToString();
        }

        private static string GetMarker()
        {
            using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
            {
                if (input == null) return "missing";
                return input.Length.ToString();
            }
        }
    }
}
