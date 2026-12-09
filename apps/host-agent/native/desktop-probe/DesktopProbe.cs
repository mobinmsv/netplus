using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

// S0 private-desktop probe: runs on a private desktop, creates a window, tries
// PrintWindow and a screen BitBlt, and records what it actually observed.
// It never switches the input desktop and never injects input.
internal static class DesktopProbe
{
    private const int UoiName = 2;

    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern IntPtr GetThreadDesktop(uint threadId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetUserObjectInformation(IntPtr handle, int index, StringBuilder info, int length, out int needed);
    [DllImport("user32.dll")] private static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int width, int height);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern bool BitBlt(IntPtr dst, int x, int y, int width, int height, IntPtr src, int sx, int sy, uint rop);

    private sealed class ProbeForm : Form
    {
        public ProbeForm()
        {
            Text = "NetPlus Private Desktop Probe";
            ClientSize = new Size(640, 480);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            MinimizeBox = false;
            BackColor = Color.White;
            var label = new Label
            {
                AutoSize = true,
                Location = new Point(24, 24),
                Text = "NETPLUS PRIVATE DESKTOP PROBE",
                Font = new Font("Consolas", 14f, FontStyle.Bold),
                ForeColor = Color.Black,
                BackColor = Color.White
            };
            Controls.Add(label);
        }
    }

    private static string DesktopName()
    {
        var buffer = new StringBuilder(512);
        int needed;
        if (GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), UoiName, buffer, buffer.Capacity * 2, out needed))
            return buffer.ToString();
        return "unknown";
    }

    private static int NonBlack(Bitmap bitmap)
    {
        var count = 0;
        for (var y = 0; y < bitmap.Height; y += 4)
        {
            for (var x = 0; x < bitmap.Width; x += 4)
            {
                var pixel = bitmap.GetPixel(x, y);
                if (pixel.R > 8 || pixel.G > 8 || pixel.B > 8) count++;
            }
        }
        return count;
    }

    [STAThread]
    private static void Main(string[] args)
    {
        var output = "";
        for (var i = 0; i < args.Length - 1; i++)
            if (args[i] == "--out") output = args[i + 1];
        if (string.IsNullOrEmpty(output)) Environment.Exit(2);

        var form = new ProbeForm();
        form.Show();
        Application.DoEvents();
        System.Threading.Thread.Sleep(800);
        Application.DoEvents();

        var width = form.ClientSize.Width;
        var height = form.ClientSize.Height;
        var printWindowOk = false;
        var printWindowNonBlack = 0;
        var screenNonBlack = 0;
        var inputDesktopHandle = IntPtr.Zero;
        try
        {
            using (var bitmap = new Bitmap(width, height))
            {
                using (var graphics = Graphics.FromImage(bitmap))
                {
                    var hdc = graphics.GetHdc();
                    try { printWindowOk = PrintWindow(form.Handle, hdc, 2); }
                    finally { graphics.ReleaseHdc(hdc); }
                }
                printWindowNonBlack = NonBlack(bitmap);
                bitmap.Save(output + ".printwindow.png", ImageFormat.Png);
            }
        }
        catch (Exception error)
        {
            printWindowOk = false;
            Console.Error.WriteLine(error.ToString());
        }

        try
        {
            var screen = GetDC(IntPtr.Zero);
            if (screen != IntPtr.Zero)
            {
                var memory = CreateCompatibleDC(screen);
                var bitmap = CreateCompatibleBitmap(screen, width, height);
                var previous = SelectObject(memory, bitmap);
                try
                {
                    BitBlt(memory, 0, 0, width, height, screen, 0, 0, 0x00CC0020);
                    using (var image = Image.FromHbitmap(bitmap))
                    {
                        screenNonBlack = NonBlack(new Bitmap(image));
                        image.Save(output + ".screen.png", ImageFormat.Png);
                    }
                }
                finally
                {
                    SelectObject(memory, previous);
                    DeleteObject(bitmap);
                    DeleteDC(memory);
                    ReleaseDC(IntPtr.Zero, screen);
                }
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.ToString());
        }

        try { inputDesktopHandle = OpenInputDesktop(0, false, 0x0001); }
        catch { inputDesktopHandle = IntPtr.Zero; }
        if (inputDesktopHandle != IntPtr.Zero) CloseDesktop(inputDesktopHandle);

        var json = "{" +
            "\"desktopName\":\"" + DesktopName().Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"," +
            "\"printWindowOk\":" + (printWindowOk ? "true" : "false") + "," +
            "\"printWindowNonBlack\":" + printWindowNonBlack + "," +
            "\"screenNonBlack\":" + screenNonBlack + "," +
            "\"openInputDesktop\":" + (inputDesktopHandle != IntPtr.Zero ? "true" : "false") +
            "}";
        File.WriteAllText(output, json);
        form.Close();
    }
}
