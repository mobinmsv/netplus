using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// NetPlus host webcam preview helper.
//
// This is a preview-only DirectShow/AVICap path. It captures frames from the
// host camera and writes them as length-prefixed JPEG frames on stdout. It does
// NOT create a virtual camera: applications cannot see this stream.
//
// Protocol:
//   stderr line: NETPLUS_WEBCAM_READY {"device":"...","width":640,"height":480}
//   then repeated: uint32 little-endian JPEG length, JPEG bytes
//   stdin EOF or "stop" stops capture.
internal static class NetPlusWebcamCapture
{
    private const int WM_CAP_START = 0x0400;
    private const int WM_CAP_DRIVER_CONNECT = WM_CAP_START + 10;
    private const int WM_CAP_DRIVER_DISCONNECT = WM_CAP_START + 11;
    private const int WM_CAP_EDIT_COPY = WM_CAP_START + 30;
    private const int WM_CAP_GRAB_FRAME_NOSTOP = WM_CAP_START + 61;
    private const int WS_CHILD = 0x40000000;
    private const int WS_VISIBLE = 0x10000000;

    private static volatile bool stopping = false;
    private static int fps = 5;
    private static int device = 0;
    private static int width = 640;
    private static int height = 480;

    [DllImport("avicap32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    private static extern IntPtr capCreateCaptureWindowA(string lpszWindowName, int dwStyle, int x, int y, int nWidth, int nHeight, IntPtr hWndParent, int nID);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool DestroyWindow(IntPtr hWnd);

    [STAThread]
    private static int Main(string[] args)
    {
        ParseArgs(args);
        if (fps < 1) fps = 1;
        if (fps > 15) fps = 15;

        Thread reader = new Thread(delegate()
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
        reader.IsBackground = true;
        reader.Start();

        using (var host = new Form())
        {
            host.Text = "NetPlus webcam";
            host.FormBorderStyle = FormBorderStyle.FixedToolWindow;
            host.ShowInTaskbar = false;
            host.StartPosition = FormStartPosition.Manual;
            host.Location = new Point(-2000, -2000);
            host.Size = new Size(width + 20, height + 40);
            host.Show();
            Application.DoEvents();

            IntPtr cap = capCreateCaptureWindowA("NetPlusWebcam", WS_CHILD | WS_VISIBLE, 0, 0, width, height, host.Handle, 0);
            if (cap == IntPtr.Zero) { WriteError("helper_create_failed"); return 3; }
            try
            {
                if (SendMessage(cap, WM_CAP_DRIVER_CONNECT, new IntPtr(device), IntPtr.Zero) == IntPtr.Zero)
                {
                    WriteError("camera_connect_failed");
                    return 4;
                }
                Thread.Sleep(1200);
                var stdout = Console.OpenStandardOutput();
                var writer = new BinaryWriter(stdout, Encoding.UTF8);
                Console.Error.WriteLine("NETPLUS_WEBCAM_READY {\"device\":\"camera " + device + "\",\"width\":" + width + ",\"height\":" + height + "}");
                Console.Error.Flush();

                int interval = Math.Max(66, 1000 / fps);
                int seq = 0;
                while (!stopping)
                {
                    long started = Environment.TickCount;
                    byte[] jpeg = CaptureJpeg(cap);
                    if (jpeg == null || jpeg.Length == 0)
                    {
                        Thread.Sleep(100);
                        continue;
                    }
                    writer.Write((uint)jpeg.Length);
                    writer.Write(jpeg);
                    writer.Flush();
                    seq++;
                    int elapsed = (int)(Environment.TickCount - started);
                    int wait = interval - elapsed;
                    if (wait > 0) Thread.Sleep(wait);
                }
                SendMessage(cap, WM_CAP_DRIVER_DISCONNECT, IntPtr.Zero, IntPtr.Zero);
                return 0;
            }
            finally
            {
                DestroyWindow(cap);
                host.Hide();
            }
        }
    }

    private static byte[] CaptureJpeg(IntPtr cap)
    {
        for (int attempt = 0; attempt < 3; attempt++)
        {
            SendMessage(cap, WM_CAP_GRAB_FRAME_NOSTOP, IntPtr.Zero, IntPtr.Zero);
            Thread.Sleep(80);
            SendMessage(cap, WM_CAP_EDIT_COPY, IntPtr.Zero, IntPtr.Zero);
            Thread.Sleep(60);
            if (!Clipboard.ContainsData(DataFormats.Dib)) continue;
            object data = Clipboard.GetData(DataFormats.Dib);
            var stream = data as MemoryStream;
            if (stream == null) continue;
            byte[] dib = stream.ToArray();
            if (dib.Length < 40) continue;
            int biSize = BitConverter.ToInt32(dib, 0);
            int bitCount = BitConverter.ToInt16(dib, 14);
            int palette = bitCount <= 8 ? (1 << bitCount) * 4 : 0;
            int offset = 14 + biSize + palette;
            int fileSize = 14 + dib.Length;
            using (var bmpStream = new MemoryStream())
            {
                using (var bw = new BinaryWriter(bmpStream, Encoding.UTF8, true))
                {
                    bw.Write((byte)'B'); bw.Write((byte)'M');
                    bw.Write(fileSize); bw.Write(0); bw.Write(offset);
                    bw.Write(dib);
                }
                bmpStream.Position = 0;
                using (var bmp = new Bitmap(bmpStream))
                using (var jpeg = new MemoryStream())
                {
                    var codec = GetJpegCodec();
                    if (codec == null) { bmp.Save(jpeg, ImageFormat.Jpeg); }
                    else
                    {
                        using (var parameters = new EncoderParameters(1))
                        {
                            parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
                            bmp.Save(jpeg, codec, parameters);
                        }
                    }
                    return jpeg.ToArray();
                }
            }
        }
        return null;
    }

    private static ImageCodecInfo GetJpegCodec()
    {
        foreach (var codec in ImageCodecInfo.GetImageEncoders())
            if (codec.FormatID == ImageFormat.Jpeg.Guid) return codec;
        return null;
    }

    private static void WriteError(string code)
    {
        Console.Error.WriteLine("NETPLUS_WEBCAM_ERROR {\"code\":\"" + code + "\"}");
        Console.Error.Flush();
    }

    private static void ParseArgs(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            string v = i + 1 < args.Length ? args[i + 1] : "";
            if (a == "--fps") { int.TryParse(v, out fps); i++; }
            else if (a == "--device") { int.TryParse(v, out device); i++; }
            else if (a == "--width") { int.TryParse(v, out width); i++; }
            else if (a == "--height") { int.TryParse(v, out height); i++; }
        }
    }
}
