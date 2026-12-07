using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.Globalization;
using System.IO;
using System.Text;

// NetPlus Print to PDF helper.
//
// This is deliberately a *local render* path: it composes a document and sends
// it through the real Windows spooler to "Microsoft Print to PDF" with
// PrinterSettings.PrintToFile. It does not capture an arbitrary application's
// print dialog; that needs a signed driver/port monitor and stays out of scope.
internal static class NetPlusPrintToPdf
{
    private static string printer = "Microsoft Print to PDF";
    private static string output = "";
    private static string kind = "text";
    private static string title = "NetPlus document";
    private static bool rtl = false;
    private static int maxPages = 40;

    private static int Main(string[] args)
    {
        try
        {
            ParseArgs(args);
            if (output.Length == 0) return Fail("missing --out", 4);
            output = Path.GetFullPath(output);
            string dir = Path.GetDirectoryName(output);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

            byte[] input = ReadAllStdin();
            if (input.Length == 0) return Fail("empty stdin", 4);

            string part = output + ".part";
            if (File.Exists(part)) File.Delete(part);

            int pages = 0;
            bool pageLimit = false;
            using (var doc = new PrintDocument())
            {
                doc.PrinterSettings.PrinterName = printer;
                if (!doc.PrinterSettings.IsValid) return Fail("printer_invalid", 2);
                doc.PrinterSettings.PrintToFile = true;
                doc.PrinterSettings.PrintFileName = part;
                doc.PrinterSettings.Copies = 1;
                doc.DocumentName = title;
                doc.PrintController = new StandardPrintController();
                doc.DefaultPageSettings.Margins = new Margins(60, 60, 60, 60);
                doc.DefaultPageSettings.PaperSize = new PaperSize("A4", 827, 1169);

                if (kind == "image")
                {
                    Image image;
                    try { image = Image.FromStream(new MemoryStream(input)); }
                    catch (Exception ex) { return Fail("bad_image:" + ex.GetType().Name, 4); }
                    using (image)
                    {
                        doc.PrintPage += delegate(object sender, PrintPageEventArgs e)
                        {
                            pages++;
                            if (pages > maxPages) { pageLimit = true; e.Cancel = true; return; }
                            Rectangle bounds = e.MarginBounds;
                            double scale = Math.Min((double)bounds.Width / image.Width, (double)bounds.Height / image.Height);
                            int w = Math.Max(1, (int)(image.Width * scale));
                            int h = Math.Max(1, (int)(image.Height * scale));
                            int x = bounds.Left + (bounds.Width - w) / 2;
                            int y = bounds.Top + (bounds.Height - h) / 2;
                            e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            e.Graphics.DrawImage(image, new Rectangle(x, y, w, h));
                            e.HasMorePages = false;
                        };
                        doc.Print();
                    }
                }
                else
                {
                    string text;
                    using (var reader = new StreamReader(new MemoryStream(input), new UTF8Encoding(false), true))
                        text = reader.ReadToEnd();
                    var lines = BuildLines(text, doc.DefaultPageSettings.Margins, doc.DefaultPageSettings.PaperSize);
                    int lineIndex = 0;
                    using (var font = new Font("Segoe UI", 11, FontStyle.Regular, GraphicsUnit.Point))
                    using (var heading = new Font("Segoe UI", 16, FontStyle.Bold, GraphicsUnit.Point))
                    using (var format = new StringFormat())
                    {
                        format.Alignment = rtl ? StringAlignment.Far : StringAlignment.Near;
                        format.FormatFlags = rtl ? StringFormatFlags.DirectionRightToLeft : 0;
                        doc.PrintPage += delegate(object sender, PrintPageEventArgs e)
                        {
                            pages++;
                            if (pages > maxPages) { pageLimit = true; e.Cancel = true; return; }
                            Graphics g = e.Graphics;
                            Rectangle bounds = e.MarginBounds;
                            float y = bounds.Top;
                            if (pages == 1)
                            {
                                g.DrawString(title, heading, Brushes.Black, new RectangleF(bounds.Left, y, bounds.Width, heading.GetHeight(g) + 8), format);
                                y += heading.GetHeight(g) + 10;
                            }
                            while (lineIndex < lines.Count)
                            {
                                float height = font.GetHeight(g) + 2;
                                if (y + height > bounds.Bottom) break;
                                g.DrawString(lines[lineIndex], font, Brushes.Black,
                                    new RectangleF(bounds.Left, y, bounds.Width, height + 6), format);
                                y += height;
                                lineIndex++;
                            }
                            e.HasMorePages = lineIndex < lines.Count;
                        };
                        doc.Print();
                    }
                }
            }

            if (pageLimit)
            {
                TryDelete(part);
                return Fail("page_limit:" + maxPages.ToString(CultureInfo.InvariantCulture), 3);
            }
            if (!File.Exists(part)) return Fail("pdf_not_created", 5);
            if (!HasPdfMagic(part))
            {
                TryDelete(part);
                return Fail("pdf_magic_missing", 5);
            }
            if (File.Exists(output)) File.Delete(output);
            File.Move(part, output);
            long bytes = new FileInfo(output).Length;
            Console.WriteLine("{\"pages\":" + pages + ",\"bytes\":" + bytes + ",\"printer\":\"" + Escape(printer) + "\"}");
            return 0;
        }
        catch (Exception ex)
        {
            return Fail(ex.ToString(), 5);
        }
    }

    private static List<string> BuildLines(string text, Margins margins, PaperSize paper)
    {
        var result = new List<string>();
        string normalized = text.Replace("\r\n", "\n").Replace('\r', '\n');
        foreach (string raw in normalized.Split('\n'))
        {
            string line = raw;
            if (line.Length > 140) line = line.Substring(0, 140);
            result.Add(line.Length == 0 ? " " : line);
        }
        if (result.Count == 0) result.Add(" ");
        return result;
    }

    private static byte[] ReadAllStdin()
    {
        using (var ms = new MemoryStream())
        {
            byte[] buffer = new byte[81920];
            int n;
            while ((n = Console.OpenStandardInput().Read(buffer, 0, buffer.Length)) > 0)
                ms.Write(buffer, 0, n);
            return ms.ToArray();
        }
    }

    private static bool HasPdfMagic(string path)
    {
        using (var fs = File.OpenRead(path))
        {
            byte[] sig = new byte[5];
            if (fs.Read(sig, 0, sig.Length) != 5) return false;
            return Encoding.ASCII.GetString(sig) == "%PDF-";
        }
    }

    private static void ParseArgs(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            string v = i + 1 < args.Length ? args[i + 1] : "";
            if (a == "--printer") { printer = v; i++; }
            else if (a == "--out") { output = v; i++; }
            else if (a == "--kind") { kind = v; i++; }
            else if (a == "--title") { title = v; i++; }
            else if (a == "--rtl") rtl = true;
            else if (a == "--max-pages") { int.TryParse(v, out maxPages); i++; }
        }
        if (maxPages < 1) maxPages = 1;
        if (maxPages > 200) maxPages = 200;
        if (kind != "text" && kind != "image") kind = "text";
    }

    private static int Fail(string code, int exit)
    {
        Console.WriteLine("{\"error\":\"" + Escape(code) + "\"}");
        return exit;
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static string Escape(string value)
    {
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }
}
