using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class InstallDocuments
{
    internal const string Terms = "PaperThink.UserAgreement.md";
    internal const string Privacy = "PaperThink.PrivacyNotice.md";

    private static string ReadDocument(string resource)
    {
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
        using (var reader = new StreamReader(source, Encoding.UTF8))
            return reader.ReadToEnd().Replace("\r\n", "\n").TrimEnd('\n');
    }

    internal static void RecordAgreement(Action<string, byte[]> writeAtomically)
    {
        var location = Environment.GetEnvironmentVariable("PAPERTHINK_HOME");
        if (String.IsNullOrWhiteSpace(location)) location = Environment.GetEnvironmentVariable("PAPERREAD_HOME");
        if (String.IsNullOrWhiteSpace(location)) location = Environment.GetEnvironmentVariable("USERPROFILE");
        if (String.IsNullOrWhiteSpace(location)) location = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (String.IsNullOrWhiteSpace(location)) return;

        using (var hash = SHA256.Create())
        {
            var revision = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(ReadDocument(Terms))))
                .Replace("-", "").ToLowerInvariant();
            var receipt = new JavaScriptSerializer().Serialize(new {
                revision = revision,
                acceptedAt = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
            });
            location = Path.GetFullPath(location.Trim());
            Directory.CreateDirectory(location);
            writeAtomically(Path.Combine(location, ".paperthink-terms.json"), Encoding.UTF8.GetBytes(receipt));
        }
    }

    internal static void Show(IWin32Window owner, string resource)
    {
        var lines = ReadDocument(resource).Split('\n');
        using (var view = new Form {
            Text = lines[0].TrimStart('#', ' '),
            AutoScaleDimensions = new SizeF(96, 96),
            AutoScaleMode = AutoScaleMode.Dpi,
            ClientSize = new Size(620, 482),
            MinimumSize = new Size(410, 300),
            StartPosition = FormStartPosition.CenterParent,
            MinimizeBox = false,
            BackColor = Color.White,
            Padding = new Padding(19, 17, 19, 12),
        })
        using (var font = new Font("Segoe UI", 10))
        using (var title = new Font("Segoe UI", 15, FontStyle.Bold))
        using (var bold = new Font(font, FontStyle.Bold))
        {
            var document = new RichTextBox {
                AccessibleName = view.Text, ReadOnly = true, DetectUrls = false, WordWrap = true,
                Dock = DockStyle.Fill, Font = font, BackColor = Color.White, ForeColor = Color.FromArgb(24, 39, 64),
                BorderStyle = BorderStyle.None,
            };
            foreach (var line in lines)
            {
                var highlighted = line.StartsWith("> ", StringComparison.Ordinal);
                var text = highlighted ? line.Substring(2) : line;
                var ink = highlighted ? Color.FromArgb(157, 41, 55) : document.ForeColor;
                document.SelectionColor = ink;
                if (text.StartsWith("#", StringComparison.Ordinal))
                {
                    document.SelectionFont = text.StartsWith("# ", StringComparison.Ordinal) ? title : bold;
                    document.AppendText(text.TrimStart('#', ' ') + "\n");
                    continue;
                }
                var segments = text.Split(new[] { "**" }, StringSplitOptions.None);
                for (var index = 0; index < segments.Length; index++)
                {
                    document.SelectionFont = index % 2 == 0 ? font : bold;
                    document.SelectionColor = ink;
                    document.AppendText(segments[index]);
                }
                document.AppendText("\n");
            }
            document.Select(0, 0);
            var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 44, FlowDirection = FlowDirection.RightToLeft };
            var close = new Button { Text = "关闭", AutoSize = true, DialogResult = DialogResult.Cancel, MinimumSize = new Size(80, 30) };
            var copy = new Button { Text = "复制全文", AutoSize = true, MinimumSize = new Size(90, 30) };
            copy.Click += (sender, args) => {
                try { Clipboard.SetText(document.Text); copy.Text = "已复制"; }
                catch (System.Runtime.InteropServices.ExternalException) { copy.Text = "请重试复制"; }
            };
            footer.Controls.Add(close);
            footer.Controls.Add(copy);
            view.Controls.Add(document);
            view.Controls.Add(footer);
            view.CancelButton = close;
            view.ShowDialog(owner);
        }
    }
}
