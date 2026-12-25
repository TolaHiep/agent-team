// The Explorer dialog of Windows for choosing one folder. Compiled by desktop.ps1 on Windows PowerShell 5.1, so C# 5 only.
using System;
using System.Runtime.InteropServices;

public static class StudioFolderPicker {
  const uint PickFolders = 0x20, ForceFileSystem = 0x40, FileSystemPath = 0x80058000;
  const int Cancelled = unchecked((int)0x800704C7);

  // Before the first window: otherwise Windows stretches a small picture of the dialog on a scaled screen.
  public static void UseRealPixels() { SetProcessDPIAware(); }

  // Returns null when the user closes the dialog. Throws when Windows cannot make or show it.
  public static string Choose(IntPtr owner, string title, string start) {
    var dialog = (IFileDialog)new FileOpenDialog();
    try {
      uint options;
      dialog.GetOptions(out options);
      dialog.SetOptions(options | PickFolders | ForceFileSystem);
      dialog.SetTitle(title);
      dialog.SetOkButtonLabel("Ch\u1ecdn th\u01b0 m\u1ee5c n\u00e0y");
      IShellItem folder;
      var id = typeof(IShellItem).GUID;
      if (SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out folder) == 0) dialog.SetFolder(folder);
      // Windows gives the keyboard only to the program that got the last input. This one was started by a click in the
      // browser, so an empty mouse move in its name lets it come to the front.
      SendInput(1, new Input[1], Marshal.SizeOf(typeof(Input)));
      SetForegroundWindow(owner);
      var result = dialog.Show(owner);
      if (result == Cancelled) return null;
      Marshal.ThrowExceptionForHR(result);
      dialog.GetResult(out folder);
      string path;
      folder.GetDisplayName(FileSystemPath, out path);
      return path;
    } finally { Marshal.FinalReleaseComObject(dialog); }
  }

  // INPUT with its largest member. Nested, so that the alignment is right in 32 and 64 bits; all zero is an empty mouse move.
  [StructLayout(LayoutKind.Sequential)]
  struct Input { uint type; Mouse mouse; }
  [StructLayout(LayoutKind.Sequential)]
  struct Mouse { int x, y; uint data, flags, time; IntPtr extra; }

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
    void Advise();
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

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler();
    void GetParent();
    void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
}
