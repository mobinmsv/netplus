using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using NAudio.CoreAudioApi;
using NAudio.Wave;

// NetPlus audio helper.
//
// Modes:
//   loopback  capture the default render device (whole-system mix) and write
//             length-prefixed float32 chunks on stdout.
//   mic       capture the physical microphone (Virtual* devices excluded) and
//             write length-prefixed float32 chunks on stdout.
//   render    read length-prefixed PCM16 48k stereo frames from stdin and play
//             them on the default render device.
//
// It is a preview/monitor path, not a virtual audio driver: a published
// application cannot see this microphone.
internal static class NetPlusAudioClient
{
    private static string mode = "loopback";
    private static int requestedRate = 48000;
    private static int requestedChannels = 2;
    private static volatile bool stopping = false;

    private static void Main(string[] args)
    {
        ParseArgs(args);
        try
        {
            if (mode == "render") Render();
            else Capture();
            Environment.ExitCode = 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("NETPLUS_AUDIO_ERROR {\"code\":\"" + Escape(ex.GetType().Name) + "\",\"message\":\"" + Escape(ex.Message) + "\"}");
            Console.Error.Flush();
            Environment.ExitCode = 5;
        }
    }

    private static void Capture()
    {
        IWaveIn capture;
        string endpoint;
        if (mode == "mic")
        {
            using (var enumerator = new MMDeviceEnumerator())
            {
                var devices = enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active).ToList();
                var device = devices.FirstOrDefault(d => d.FriendlyName.IndexOf("Microphone", StringComparison.OrdinalIgnoreCase) >= 0 && d.FriendlyName.IndexOf("Virtual", StringComparison.OrdinalIgnoreCase) < 0)
                    ?? enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications);
                endpoint = device.FriendlyName;
                capture = new WasapiCapture(device);
            }
        }
        else
        {
            capture = new WasapiLoopbackCapture();
            endpoint = "default render mix";
        }
        using (capture)
        {
            WaveFormat format = capture.WaveFormat;
            var stdout = Console.OpenStandardOutput();
            var writer = new BinaryWriter(stdout, Encoding.UTF8);
            Console.Error.WriteLine("NETPLUS_AUDIO_READY {\"mode\":\"" + mode + "\",\"endpoint\":\"" + Escape(endpoint) + "\",\"sampleRate\":" + format.SampleRate + ",\"channels\":" + format.Channels + ",\"bits\":" + format.BitsPerSample + ",\"encoding\":\"" + format.Encoding + "\"}");
            Console.Error.Flush();

            var startReader = new Thread(delegate()
            {
                try
                {
                    while (true)
                    {
                        string line = Console.In.ReadLine();
                        if (line == null || line.Trim().Equals("stop", StringComparison.OrdinalIgnoreCase)) break;
                    }
                }
                catch { }
                stopping = true;
            });
            startReader.IsBackground = true;
            startReader.Start();

            capture.DataAvailable += delegate(object sender, WaveInEventArgs e)
            {
                if (e.BytesRecorded <= 0) return;
                lock (writer)
                {
                    writer.Write((uint)e.BytesRecorded);
                    writer.Write(e.Buffer, 0, e.BytesRecorded);
                    writer.Flush();
                }
            };
            capture.StartRecording();
            while (!stopping) Thread.Sleep(100);
            capture.StopRecording();
        }
    }

    private static void Render()
    {
        var format = new WaveFormat(48000, 16, 2);
        var provider = new BufferedWaveProvider(format);
        provider.BufferDuration = TimeSpan.FromMilliseconds(500);
        provider.DiscardOnBufferOverflow = true;
        using (var output = new WaveOutEvent())
        {
            output.Init(provider);
            output.Play();
            Console.Error.WriteLine("NETPLUS_AUDIO_READY {\"mode\":\"render\",\"sampleRate\":48000,\"channels\":2,\"bits\":16,\"encoding\":\"Pcm\"}");
            Console.Error.Flush();
            var stdin = Console.OpenStandardInput();
            byte[] header = new byte[4];
            while (true)
            {
                if (!ReadExactly(stdin, header, 4)) break;
                int length = BitConverter.ToInt32(header, 0);
                if (length <= 0 || length > 1024 * 1024) break;
                byte[] payload = new byte[length];
                if (!ReadExactly(stdin, payload, length)) break;
                provider.AddSamples(payload, 0, length);
            }
            Thread.Sleep(150);
        }
    }

    private static bool ReadExactly(Stream stream, byte[] buffer, int count)
    {
        int offset = 0;
        while (offset < count)
        {
            int n = stream.Read(buffer, offset, count - offset);
            if (n <= 0) return false;
            offset += n;
        }
        return true;
    }

    private static void ParseArgs(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            string v = i + 1 < args.Length ? args[i + 1] : "";
            if (a == "--mode") { mode = v; i++; }
            else if (a == "--rate") { int.TryParse(v, out requestedRate); i++; }
            else if (a == "--channels") { int.TryParse(v, out requestedChannels); i++; }
        }
        if (mode != "loopback" && mode != "mic" && mode != "render") mode = "loopback";
    }

    private static string Escape(string value)
    {
        return (value ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
    }
}
