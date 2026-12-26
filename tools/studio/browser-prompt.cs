// Asks whether a browser may use Studio. Compiled by desktop.ps1 together with folder-picker.cs, so C# 5 only.
using System;
using System.Drawing;
using System.Windows.Forms;

public static class StudioBrowserPrompt {
  // Only a press on `allow` is a yes; Enter, Esc and closing the window are a no.
  public static bool Ask(string title, string text, string code, string advice, string allow, string deny) {
    Application.EnableVisualStyles();
    using (var form = Build(title, text, code, advice, allow, deny)) return form.ShowDialog() == DialogResult.Yes;
  }

  public static Form Build(string title, string text, string code, string advice, string allow, string deny) {
    var font = SystemFonts.MessageBoxFont;
    var form = new Form {
      Text = title, Font = font, TopMost = true, MinimizeBox = false, MaximizeBox = false, FormBorderStyle = FormBorderStyle.FixedDialog,
      StartPosition = FormStartPosition.Manual, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, BackColor = SystemColors.Window
    };
    var yes = new Button { Name = "allow", Text = allow, DialogResult = DialogResult.Yes, Enabled = false };
    var no = new Button { Name = "deny", Text = deny, DialogResult = DialogResult.No };
    foreach (var button in new[] { yes, no }) { button.AutoSize = true; button.MinimumSize = new Size(font.Height * 6, font.Height * 2); button.UseVisualStyleBackColor = true; }
    var buttons = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Fill, Padding = new Padding(font.Height / 2) };
    buttons.Controls.Add(no); buttons.Controls.Add(yes);
    var rows = new TableLayoutPanel { AutoSize = true, ColumnCount = 1 };
    var large = new Font(font.FontFamily, font.Size * 2, FontStyle.Bold);
    foreach (var words in new[] { text, code, advice }) rows.Controls.Add(new Label {
      Name = words == code ? "code" : "", Text = words, Font = words == code ? large : font, AutoSize = true, MaximumSize = new Size(font.Height * 28, 0),
      Margin = new Padding(font.Height, words == code ? 0 : font.Height, font.Height, 0), UseMnemonic = false
    });
    rows.Controls.Add(buttons);
    form.Controls.Add(rows);
    form.AcceptButton = no; form.CancelButton = no; form.ActiveControl = no;
    form.Load += delegate {
      var place = StudioFolderPicker.Place(StudioFolderPicker.WorkArea(StudioFolderPicker.cameFrom), form.Width, form.Height);
      form.Location = new Point(place[0], place[1]);
    };
    // A click that was meant for what lay here before must not be a yes.
    var wait = new Timer { Interval = 1000 };
    wait.Tick += delegate { wait.Stop(); yes.Enabled = true; };
    form.Shown += delegate { StudioFolderPicker.BringForward(form.Handle); wait.Start(); };
    form.Disposed += delegate { wait.Dispose(); large.Dispose(); };
    return form;
  }
}
