using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Deterministic input-to-display marker for scripts/bench/input-latency.mjs.
// Black <-> white on Space. The client center is a solid color with no text.
namespace NetPlusLatencyMarker
{
    internal sealed class MarkerForm : Form
    {
        private bool white;
        private const int WmHotkey = 0x0312;
        private const int HotkeyId = 1;
        private const uint VkF9 = 0x78;

        [DllImport("user32.dll")]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        internal MarkerForm()
        {
            Text = "NetPlus Latency Marker";
            ClientSize = new Size(640, 480);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            KeyPreview = true;
            DoubleBuffered = true;
            BackColor = Color.Black;
            ForeColor = Color.Gainsboro;
            var hint = new Label
            {
                AutoSize = true,
                Location = new Point(12, 10),
                Text = "NETPLUS LATENCY MARKER  —  press F9 (or SPACE when focused)",
                Font = new Font("Consolas", 10f, FontStyle.Regular)
            };
            Controls.Add(hint);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            RegisterHotKey(Handle, HotkeyId, 0, VkF9);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            UnregisterHotKey(Handle, HotkeyId);
            base.OnFormClosed(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WmHotkey && m.WParam.ToInt32() == HotkeyId)
            {
                Toggle();
                return;
            }
            base.WndProc(ref m);
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == Keys.Space)
            {
                Toggle();
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        private void Toggle()
        {
            white = !white;
            BackColor = white ? Color.White : Color.Black;
            ForeColor = white ? Color.Black : Color.Gainsboro;
            Invalidate();
        }

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MarkerForm());
        }
    }
}
