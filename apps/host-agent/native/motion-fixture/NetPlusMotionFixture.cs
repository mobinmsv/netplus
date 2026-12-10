using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

// Local benchmark fixture only. Animates a rectangle at ~60 fps so the desktop
// capture path has deterministic motion; it is not a product feature.
namespace NetPlusMotionFixture
{
    internal sealed class MotionForm : Form
    {
        private int offset;
        private readonly Timer timer;

        internal MotionForm()
        {
            Text = "NetPlus Motion Fixture";
            ClientSize = new Size(800, 450);
            StartPosition = FormStartPosition.CenterScreen;
            TopMost = true;
            BackColor = Color.FromArgb(18, 24, 38);
            DoubleBuffered = true;
            timer = new Timer { Interval = 33 };
            timer.Tick += (_, __) =>
            {
                offset += 12;
                if (offset > ClientSize.Width + 180) offset = -180;
                Invalidate();
            };
            timer.Start();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (var background = new SolidBrush(Color.FromArgb(18, 24, 38)))
                e.Graphics.FillRectangle(background, ClientRectangle);
            using (var block = new SolidBrush(Color.FromArgb(66, 153, 225)))
                e.Graphics.FillRectangle(block, offset, 150, 150, 150);
            using (var accent = new SolidBrush(Color.FromArgb(240, 246, 255)))
                e.Graphics.FillRectangle(accent, offset + 30, 180, 90, 90);
        }

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MotionForm());
        }
    }
}
