// The Explorer dialog of Windows for choosing one folder. Compiled by desktop.ps1 on Windows PowerShell 5.1, so C# 5 only.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class StudioFolderPicker {
  const uint PickFolders = 0x20, ForceFileSystem = 0x40, FileSystemPath = 0x80058000;
  const int Cancelled = unchecked((int)0x800704C7);
  internal static IntPtr cameFrom;

  // Before the first window. Real pixels: otherwise Windows stretches a small picture of the dialog on a scaled screen. The
  // window in front is the browser the user has just clicked in; the dialog opens on its screen.
  public static void Prepare() { SetProcessDPIAware(); cameFrom = GetForegroundWindow(); }

  // Returns null when the user closes the dialog. Throws when Windows cannot make or show it.
  public static string Choose(IntPtr owner, string title, string start) {
    var dialog = (IFileDialog)new FileOpenDialog();
    try {
      uint options, cookie;
      dialog.GetOptions(out options);
      dialog.SetOptions(options | PickFolders | ForceFileSystem);
      dialog.SetTitle(title);
      dialog.SetOkButtonLabel("Ch\u1ecdn th\u01b0 m\u1ee5c n\u00e0y");
      IShellItem folder;
      var id = typeof(IShellItem).GUID;
      if (SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out folder) == 0) dialog.SetFolder(folder);
      var events = new Events(dialog);
      dialog.Advise(events, out cookie);
      BringForward(owner);
      var result = dialog.Show(owner);
      if (events.Chosen != null) return events.Chosen;
      if (result == Cancelled) return null;
      Marshal.ThrowExceptionForHR(result);
      dialog.GetResult(out folder);
      return PathOf(folder);
    } finally { Marshal.FinalReleaseComObject(dialog); }
  }

  // The folder one press of the button means, or null when Windows should answer itself, for example that a path does not
  // exist. Left alone, Windows only opens a typed path on Enter and waits for a second press.
  public static string Resolve(string typed, string folder, string selected) {
    try {
      typed = typed.Trim().Trim('"').Trim();
      if (typed == "") return folder;
      if (typed.Length == 2 && typed[1] == ':') typed += '\\';
      if (Path.IsPathRooted(typed)) {
        // Without a slash after the drive, or without a drive, it would count from where this program runs.
        var full = typed.Replace('/', '\\');
        return full.StartsWith("\\\\") || (full.Length > 2 && full[2] == '\\') ? Existing(Path.GetFullPath(full)) : null;
      }
      if (Same(Path.GetFileName(selected), typed)) return selected;
      if (Same(Path.GetFileName(folder), typed)) return folder;
      return Existing(Path.Combine(folder, typed));
    } catch (Exception) { return null; }
  }
  static string Existing(string path) {
    if (path.Length > Path.GetPathRoot(path).Length) path = path.TrimEnd('\\');
    return Directory.Exists(path) ? path : null;
  }
  static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.CurrentCultureIgnoreCase); }

  // The middle of a work area (left, top, right, bottom), as left, top, width, height; never larger than the area.
  public static int[] Place(int[] area, int width, int height) {
    width = Math.Min(width, area[2] - area[0]); height = Math.Min(height, area[3] - area[1]);
    return new[] { area[0] + (area[2] - area[0] - width) / 2, area[1] + (area[3] - area[1] - height) / 2, width, height };
  }
  // The screen of a window, else the one with the mouse. Asked when the dialog opens, so a screen that is gone is never used.
  public static int[] WorkArea(IntPtr window) {
    var screen = window == IntPtr.Zero ? IntPtr.Zero : MonitorFromWindow(window, 0);
    if (screen == IntPtr.Zero) { Point mouse; GetCursorPos(out mouse); screen = MonitorFromPoint(mouse, 2); }
    var info = new MonitorInfo { size = Marshal.SizeOf(typeof(MonitorInfo)) };
    GetMonitorInfo(screen, ref info);
    return new[] { info.work.left, info.work.top, info.work.right, info.work.bottom };
  }

  // Windows gives the keyboard only to the program that got the last input. This one was started by a click in the browser,
  // so an empty mouse move in its name lets it come to the front.
  internal static void BringForward(IntPtr window) {
    SendInput(1, new Input[1], Marshal.SizeOf(typeof(Input)));
    SetForegroundWindow(window);
  }
  static string PathOf(IShellItem item) { string path; item.GetDisplayName(FileSystemPath, out path); return path; }

  class Events : IFileDialogEvents {
    readonly IFileDialog dialog;
    DialogWindow window;
    public string Chosen;
    public Events(IFileDialog dialog) { this.dialog = dialog; }
    // The first event comes while the dialog exists and is not visible yet.
    public int OnFolderChanging(IFileDialog sender, IShellItem folder) {
      if (window == null) { IntPtr handle; ((IOleWindow)dialog).GetWindow(out handle); window = new DialogWindow(handle, this); }
      return 0;
    }
    // False leaves the press to Windows.
    public bool Accept(string typed) {
      IShellItem folder, selected;
      string on, picked;
      try { dialog.GetFolder(out folder); on = PathOf(folder); } catch (Exception) { return false; } // Not a folder on a disk.
      try { dialog.GetCurrentSelection(out selected); picked = PathOf(selected); } catch (Exception) { picked = on; }
      Chosen = Resolve(typed, on, picked);
      return Chosen != null;
    }
    public int OnFileOk(IFileDialog sender) { return 0; }
    public int OnFolderChange(IFileDialog sender) { return 0; }
    public int OnSelectionChange(IFileDialog sender) { return 0; }
    public int OnShareViolation(IFileDialog sender, IShellItem item, out int response) { response = 0; return 0; }
    public int OnTypeChange(IFileDialog sender) { return 0; }
    public int OnOverwrite(IFileDialog sender, IShellItem item, out int response) { response = 0; return 0; }
  }

  class DialogWindow : NativeWindow {
    const int WindowPosChanging = 0x46, ShowWindow = 0x18, Command = 0x111, Ok = 1, Cancel = 2, FolderBox = 1152;
    const uint NoSize = 1, NoMove = 2, NoOrder = 4, NoActivate = 16;
    readonly Events events;
    readonly int[] area = WorkArea(cameFrom);
    bool placed;
    public DialogWindow(IntPtr handle, Events events) { this.events = events; AssignHandle(handle); }
    protected override void WndProc(ref Message message) {
      // Windows would put it where the last one was, which may be half on another screen. Once shown it is the user's to move.
      if (message.Msg == WindowPosChanging && !placed) Centre(message.LParam);
      if (message.Msg == Command && (message.WParam.ToInt64() & 0xFFFFFFFF) == Ok) {
        var text = new StringBuilder(32768);
        GetWindowText(GetDlgItem(Handle, FolderBox), text, text.Capacity);
        // Windows ends the dialog itself only for what it has accepted, so it is told to cancel; Chosen is what counts.
        if (events.Accept(text.ToString())) message.WParam = (IntPtr)Cancel;
      }
      base.WndProc(ref message);
      if (message.Msg == ShowWindow && message.WParam != IntPtr.Zero && !placed) {
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, NoSize | NoOrder | NoActivate); // Goes through Centre, in its final size.
        placed = true;
      }
    }
    void Centre(IntPtr data) {
      var change = (WindowPos)Marshal.PtrToStructure(data, typeof(WindowPos));
      if ((change.flags & NoSize) != 0) { Rect now; GetWindowRect(Handle, out now); change.width = now.right - now.left; change.height = now.bottom - now.top; }
      var place = Place(area, change.width, change.height);
      change.left = place[0]; change.top = place[1]; change.width = place[2]; change.height = place[3];
      change.flags &= ~(NoSize | NoMove);
      Marshal.StructureToPtr(change, data, false);
    }
  }

  // INPUT with its largest member. Nested, so that the alignment is right in 32 and 64 bits; all zero is an empty mouse move.
  [StructLayout(LayoutKind.Sequential)]
  struct Input { uint type; Mouse mouse; }
  [StructLayout(LayoutKind.Sequential)]
  struct Mouse { int x, y; uint data, flags, time; IntPtr extra; }

  [StructLayout(LayoutKind.Sequential)]
  struct Point { public int x, y; }
  [StructLayout(LayoutKind.Sequential)]
  struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)]
  struct MonitorInfo { public int size; public Rect screen, work; public uint flags; }
  [StructLayout(LayoutKind.Sequential)]
  struct WindowPos { public IntPtr window, after; public int left, top, width, height; public uint flags; }

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int left, int top, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint otherwise);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint otherwise);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid id, out IShellItem item);

  [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
  class FileOpenDialog { }

  // The order of the methods is the interface; the ones not used here only keep their place.
  [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes();
    void SetFileTypeIndex();
    void GetFileTypeIndex();
    void Advise(IFileDialogEvents events, out uint cookie);
    void Unadvise();
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem folder);
    void SetFolder(IShellItem folder);
    void GetFolder(out IShellItem folder);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName();
    void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel();
    void GetResult(out IShellItem item);
  }

  [ComImport, Guid("973510DB-7D7F-452B-8975-74A85828D354"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialogEvents {
    [PreserveSig] int OnFileOk(IFileDialog sender);
    [PreserveSig] int OnFolderChanging(IFileDialog sender, IShellItem folder);
    [PreserveSig] int OnFolderChange(IFileDialog sender);
    [PreserveSig] int OnSelectionChange(IFileDialog sender);
    [PreserveSig] int OnShareViolation(IFileDialog sender, IShellItem item, out int response);
    [PreserveSig] int OnTypeChange(IFileDialog sender);
    [PreserveSig] int OnOverwrite(IFileDialog sender, IShellItem item, out int response);
  }

  [ComImport, Guid("00000114-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IOleWindow { void GetWindow(out IntPtr window); }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
}
