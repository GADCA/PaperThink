using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class InstallWindow : Form
{
    private static readonly Color Ink = Color.FromArgb(24, 39, 64);
    private static readonly Color Secondary = Color.FromArgb(66, 84, 112);
    private static readonly Color Accent = Color.FromArgb(36, 91, 218);
    private static readonly Color Surface = Color.White;
    private static readonly Color Border = Color.FromArgb(215, 224, 238);
    private static readonly Color ErrorInk = Color.FromArgb(157, 41, 55);
    private readonly TextBox directory;
    private readonly Button browse;
    private readonly Button install;
    private readonly Button cancel;
    private readonly LinkLabel restore;
    private readonly FlowLayoutPanel locationActions;
    private readonly TableLayoutPanel agreementPanel;
    private readonly CheckBox consent;
    private readonly Label heading;
    private readonly Label status;
    private readonly Panel statusPanel;
    private readonly ProgressBar progress;
    private readonly Func<string, bool> installTo;
    private readonly Font headingFont = new Font("Segoe UI", 17, FontStyle.Bold);
    private readonly Font bodyFont = new Font("Segoe UI", 10);
    private bool installing;
    private bool installed;
    private bool readerWasOpen;

    internal string InstalledPath { get; private set; }
    internal bool OpenAfterInstall { get; private set; }

    internal InstallWindow(string defaultPath, Func<string, bool> installTo)
    {
        this.installTo = installTo;
        Text = "PaperThink Beta 安装程序";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = bodyFont;
        ClientSize = new Size(700, 425);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;
        MinimizeBox = false;
        BackColor = Surface;
        ForeColor = Ink;

        var shell = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2 };
        shell.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 158));
        shell.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        shell.Controls.Add(new BrandPanel { Dock = DockStyle.Fill, Margin = new Padding(0) }, 0, 0);
        var layout = new TableLayoutPanel {
            Dock = DockStyle.Fill, Margin = new Padding(0), Padding = new Padding(33, 13, 33, 19),
            ColumnCount = 1, RowCount = 7,
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (var row = 0; row < 5; row++) layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));

        heading = new Label {
            Text = "安装位置", Font = headingFont, AutoSize = true,
            Margin = new Padding(0, 0, 0, 10),
        };
        var pathBox = new RoundedPanel(Color.FromArgb(246, 249, 254), 8) {
            Dock = DockStyle.Fill, Height = 43, Margin = new Padding(0, 0, 0, 10), Padding = new Padding(13, 2, 13, 2),
        };
        var pathRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = new Padding(0) };
        pathRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 29));
        pathRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        pathRow.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        directory = new TextBox {
            Text = defaultPath, AccessibleName = "安装目录", Anchor = AnchorStyles.Left | AnchorStyles.Right,
            Margin = new Padding(0), BorderStyle = BorderStyle.None, ForeColor = Ink, BackColor = pathBox.BackColor,
        };
        pathRow.Controls.Add(new FolderGlyph { Dock = DockStyle.Fill, Margin = new Padding(0) }, 0, 0);
        pathRow.Controls.Add(directory, 1, 0);
        pathBox.Controls.Add(pathRow);

        locationActions = new FlowLayoutPanel {
            Dock = DockStyle.Fill, AutoSize = true, WrapContents = false, Margin = new Padding(0, 0, 0, 12),
        };
        browse = MakeButton("浏览文件夹…", false, 110);
        browse.Margin = new Padding(0, 0, 14, 0);
        restore = new LinkLabel {
            Text = "使用默认位置", AutoSize = true, Anchor = AnchorStyles.Left,
            Margin = new Padding(0), LinkColor = Accent, ActiveLinkColor = Ink, LinkBehavior = LinkBehavior.HoverUnderline,
        };
        restore.LinkClicked += (sender, args) => { if (!installing && !installed) directory.Text = defaultPath; };
        locationActions.Controls.Add(browse);
        locationActions.Controls.Add(restore);

        agreementPanel = new TableLayoutPanel {
            Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 2, RowCount = 1,
            Margin = new Padding(0, 1, 0, 8),
        };
        agreementPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        agreementPanel.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        agreementPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var agreementLine = new FlowLayoutPanel {
            Dock = DockStyle.Fill, AutoSize = true, WrapContents = false, Margin = new Padding(0),
        };
        consent = new CheckBox {
            Text = "我已阅读并同意", AccessibleName = "我已阅读并同意《软件使用协议》",
            AutoSize = true, Margin = new Padding(0, 1, 2, 2), Checked = false,
        };
        var terms = DocumentLink("《软件使用协议》", InstallDocuments.Terms);
        var privacy = DocumentLink("隐私与数据说明", InstallDocuments.Privacy);
        agreementLine.Controls.Add(consent);
        agreementLine.Controls.Add(terms);
        agreementPanel.Controls.Add(agreementLine, 0, 0);
        agreementPanel.Controls.Add(privacy, 1, 0);

        statusPanel = new RoundedPanel(Surface, 9) {
            Dock = DockStyle.Fill, Height = 44, Margin = new Padding(0), Padding = new Padding(0, 3, 0, 3), Visible = false,
        };
        status = new Label {
            Dock = DockStyle.Fill, AccessibleRole = AccessibleRole.StatusBar, TextAlign = ContentAlignment.TopLeft,
            ForeColor = Secondary,
        };
        progress = new ProgressBar {
            Dock = DockStyle.Bottom, Height = 5, Style = ProgressBarStyle.Marquee, Visible = false,
        };
        statusPanel.Controls.Add(status);
        statusPanel.Controls.Add(progress);
        var footer = new TableLayoutPanel {
            Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 2, RowCount = 1,
            Margin = new Padding(0), Padding = new Padding(0, 13, 0, 0),
        };
        footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        footer.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        footer.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        footer.Paint += (sender, args) => {
            using (var divider = new Pen(Border)) args.Graphics.DrawLine(divider, 0, 0, footer.ClientSize.Width, 0);
        };
        var version = new Label {
            Text = VersionLabel() + "  ·  Windows x64",
            AutoSize = true, Anchor = AnchorStyles.Left, ForeColor = Secondary, Margin = new Padding(0),
        };
        var actions = new FlowLayoutPanel {
            Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft,
            AutoSize = true, WrapContents = false, Margin = new Padding(0),
        };
        install = MakeButton("安装", true, 115);
        install.Enabled = false;
        install.Margin = new Padding(10, 0, 0, 0);
        cancel = new InstallButton("取消", false, true) { AutoSize = true };
        cancel.MinimumSize = new Size(86, 39);
        cancel.Margin = new Padding(0);
        cancel.DialogResult = DialogResult.Cancel;
        actions.Controls.Add(install);
        actions.Controls.Add(cancel);
        footer.Controls.Add(version, 0, 0);
        footer.Controls.Add(actions, 1, 0);

        layout.Controls.Add(heading, 0, 0);
        layout.Controls.Add(pathBox, 0, 1);
        layout.Controls.Add(locationActions, 0, 2);
        layout.Controls.Add(agreementPanel, 0, 3);
        layout.Controls.Add(statusPanel, 0, 4);
        layout.Controls.Add(footer, 0, 6);
        shell.Controls.Add(layout, 0, 1);
        Controls.Add(shell);
        AcceptButton = install;
        CancelButton = cancel;
        browse.Click += Browse;
        consent.CheckedChanged += (sender, args) => { install.Enabled = !installing && (installed || consent.Checked); };
        install.Click += InstallSelected;
        FormClosing += (sender, args) => { if (installing) args.Cancel = true; };
    }

    private static Button MakeButton(string text, bool primary, int width)
    {
        return new InstallButton(text, primary, false) {
            AutoSize = true, MinimumSize = new Size(width, primary ? 39 : 33),
        };
    }

    private LinkLabel DocumentLink(string text, string file)
    {
        var link = new LinkLabel {
            Text = text, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0),
            LinkColor = Accent, ActiveLinkColor = Ink, LinkBehavior = LinkBehavior.AlwaysUnderline,
        };
        link.LinkClicked += (sender, args) => InstallDocuments.Show(this, file);
        return link;
    }

    private void SetStatus(string text, bool error)
    {
        status.Text = text;
        status.ForeColor = error ? ErrorInk : Secondary;
        statusPanel.BackColor = error ? Color.FromArgb(255, 241, 243) : Color.FromArgb(234, 242, 254);
        statusPanel.Padding = new Padding(13, 8, 13, 5);
        if (!statusPanel.Visible)
        {
            ClientSize = new Size(ClientSize.Width, ClientSize.Height + statusPanel.Height);
            statusPanel.Visible = true;
        }
    }

    private static string VersionLabel()
    {
        var info = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>();
        if (info == null) return "PaperThink";
        var version = info.InformationalVersion;
        if (version.EndsWith(".0", StringComparison.Ordinal)) version = version.Substring(0, version.Length - 2);
        return "V" + version + " Beta 1";
    }

    private void Browse(object sender, EventArgs args)
    {
        using (var picker = new FolderBrowserDialog {
            Description = "选择 PaperThink Beta 安装目录。可以新建文件夹。",
            ShowNewFolderButton = true,
            SelectedPath = System.IO.Directory.Exists(directory.Text) ? directory.Text : "",
        })
        {
            if (picker.ShowDialog(this) == DialogResult.OK) directory.Text = picker.SelectedPath;
        }
    }

    protected override bool ProcessCmdKey(ref Message message, Keys keyData)
    {
        if (keyData == (Keys.Alt | Keys.D) && directory.CanFocus)
        {
            directory.Focus();
            return true;
        }
        return base.ProcessCmdKey(ref message, keyData);
    }

    private async void InstallSelected(object sender, EventArgs args)
    {
        if (installing) return;
        if (installed)
        {
            OpenAfterInstall = !readerWasOpen;
            DialogResult = DialogResult.OK;
            return;
        }
        if (!consent.Checked) return;

        var destination = directory.Text;
        installing = true;
        directory.Enabled = browse.Enabled = restore.Enabled = agreementPanel.Enabled = install.Enabled = cancel.Enabled = false;
        progress.Visible = true;
        SetStatus("正在检查目录并写入程序文件…", false);
        try
        {
            readerWasOpen = await Task.Run(() => installTo(destination));
            InstalledPath = destination;
            installed = true;
            heading.Text = "安装完成";
            SetStatus(readerWasOpen
                ? "旧窗口仍在运行。保存工作并退出后，即可从桌面或开始菜单打开新版。"
                : "可以立即打开测试版。配置与正式版分开保存。", false);
            install.Text = readerWasOpen ? "完成" : "打开 PaperThink";
            cancel.Text = "关闭";
            locationActions.Visible = false;
            agreementPanel.Visible = false;
            if (readerWasOpen) cancel.Visible = false;
        }
        catch (UnauthorizedAccessException)
        {
            SetStatus("Windows 拒绝写入该目录。请在文件资源管理器中双击安装包，或改选当前程序可写的目录。", true);
        }
        catch (Exception error)
        {
            SetStatus(error.Message, true);
        }
        finally
        {
            installing = false;
            directory.Enabled = browse.Enabled = restore.Enabled = agreementPanel.Enabled = !installed;
            install.Enabled = installed || consent.Checked;
            cancel.Enabled = true;
            progress.Visible = false;
        }
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) { headingFont.Dispose(); bodyFont.Dispose(); }
    }

    private static GraphicsPath RoundedOutline(RectangleF bounds, float radius)
    {
        var diameter = Math.Min(radius * 2, Math.Min(bounds.Width, bounds.Height));
        var path = new GraphicsPath();
        path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 180, 90);
        path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 90);
        path.AddArc(bounds.Right - diameter, bounds.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(bounds.Left, bounds.Bottom - diameter, diameter, diameter, 90, 90);
        path.CloseFigure();
        return path;
    }

    private sealed class InstallButton : Button
    {
        private readonly bool primary;
        private readonly bool quiet;
        private bool hover;

        internal InstallButton(string label, bool primary, bool quiet)
        {
            Text = label;
            this.primary = primary;
            this.quiet = quiet;
            Cursor = Cursors.Hand;
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }

        protected override void OnMouseEnter(EventArgs args) { hover = true; Invalidate(); base.OnMouseEnter(args); }
        protected override void OnMouseLeave(EventArgs args) { hover = false; Invalidate(); base.OnMouseLeave(args); }

        protected override void OnPaint(PaintEventArgs args)
        {
            var graphics = args.Graphics;
            if (Width < 2 || Height < 2) return;
            var surface = Parent == null ? Surface : Parent.BackColor;
            graphics.Clear(surface);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var color = !Enabled ? Color.FromArgb(231, 237, 248) :
                primary ? (hover ? Color.FromArgb(29, 77, 190) : Accent) :
                hover ? Color.FromArgb(237, 244, 253) : surface;
            using (var outline = RoundedOutline(new RectangleF(.5f, .5f, Width - 1, Height - 1), 9 * graphics.DpiX / 96f))
            using (var fill = new SolidBrush(color))
            using (var border = new Pen(Focused && ShowFocusCues ? Accent : Border))
            {
                graphics.FillPath(fill, outline);
                if ((!primary && !quiet) || (Focused && ShowFocusCues)) graphics.DrawPath(border, outline);
            }
            var ink = !Enabled ? Secondary : primary ? Color.White : Ink;
            TextRenderer.DrawText(graphics, Text, Font, ClientRectangle, ink,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    private sealed class FolderGlyph : Control
    {
        protected override void OnPaint(PaintEventArgs args)
        {
            var g = args.Graphics;
            var scale = g.DpiX / 96f;
            g.TranslateTransform(1, (Height - 13 * scale) / 2);
            g.ScaleTransform(scale, scale);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var line = new Pen(Secondary, 1.4f) { LineJoin = LineJoin.Round })
                g.DrawPolygon(line, new[] {
                    new PointF(1, 1), new PointF(7, 1), new PointF(9, 3), new PointF(17, 3),
                    new PointF(17, 12), new PointF(1, 12),
                });
        }
    }

    private sealed class RoundedPanel : Panel
    {
        private readonly int radius;

        internal RoundedPanel(Color color, int radius)
        {
            this.radius = radius;
            BackColor = color;
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        }

        protected override void OnPaintBackground(PaintEventArgs args)
        {
            var bounds = ClientRectangle;
            if (bounds.Width < 2 || bounds.Height < 2) return;
            args.Graphics.Clear(Parent == null ? Surface : Parent.BackColor);
            args.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = RoundedOutline(new RectangleF(.5f, .5f, bounds.Width - 1, bounds.Height - 1),
                radius * args.Graphics.DpiX / 96f))
            using (var fill = new SolidBrush(BackColor))
            using (var stroke = new Pen(Border))
            {
                args.Graphics.FillPath(fill, path);
                if (BackColor != Surface) args.Graphics.DrawPath(stroke, path);
            }
        }
    }

    private sealed class BrandPanel : Control
    {
        private readonly Bitmap clouds = ReadBitmap("PaperThink.InstallerCover.jpg");
        private readonly Bitmap logo = ReadBitmap("PaperThink.Brand.png");
        private readonly Font nameFont = new Font("Segoe UI", 27, FontStyle.Bold);
        private readonly Font lineFont = new Font("Segoe UI", 12);

        internal BrandPanel()
        {
            BackColor = Color.FromArgb(175, 219, 248);
            SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        }

        private static Bitmap ReadBitmap(string resource)
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
            using (var picture = Image.FromStream(stream)) return new Bitmap(picture);
        }

        protected override void OnPaint(PaintEventArgs args)
        {
            var canvas = args.Graphics;
            var frame = ClientRectangle;
            if (frame.Width == 0 || frame.Height == 0) return;
            canvas.InterpolationMode = InterpolationMode.HighQualityBicubic;
            var ratio = Math.Max((float)frame.Width / clouds.Width, (float)frame.Height / clouds.Height);
            var w = clouds.Width * ratio;
            var h = clouds.Height * ratio;
            canvas.DrawImage(clouds, (frame.Width - w) * .5f, (frame.Height - h) * .46f, w, h);
            canvas.SmoothingMode = SmoothingMode.AntiAlias;
            var dpi = canvas.DpiX / 96f;
            var radius = 22 * dpi;
            var sheetTop = frame.Height - radius;
            using (var edge = new GraphicsPath())
            using (var white = new SolidBrush(Surface))
            {
                edge.AddArc(0, sheetTop, radius * 2, radius * 2, 180, 90);
                edge.AddBezier(radius, sheetTop, frame.Width * .36f, sheetTop + 18 * dpi,
                    frame.Width * .69f, sheetTop + 14 * dpi, frame.Width - radius, sheetTop);
                edge.AddArc(frame.Width - radius * 2, sheetTop, radius * 2, radius * 2, 270, 90);
                edge.AddLine(frame.Width, frame.Height + 1, 0, frame.Height + 1);
                edge.CloseFigure();
                canvas.FillPath(white, edge);
            }

            var side = (int)(78 * dpi);
            var left = (int)(29 * dpi);
            var top = ((int)sheetTop - side) / 2;
            var textLeft = left + side + (int)(9 * dpi);
            canvas.DrawImage(logo, left, top, side, side);
            TextRenderer.DrawText(canvas, "PaperThink", nameFont, new Point(textLeft, top + (int)(7 * dpi)), Ink, TextFormatFlags.NoPadding);
            TextRenderer.DrawText(canvas, "Writing is thinking on paper.", lineFont, new Point(textLeft, top + (int)(51 * dpi)),
                Secondary, TextFormatFlags.NoPadding);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { clouds.Dispose(); logo.Dispose(); nameFont.Dispose(); lineFont.Dispose(); }
            base.Dispose(disposing);
        }
    }
}
