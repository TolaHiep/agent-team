# The Windows side of folder-dialog.mjs. ASCII only, for Windows PowerShell 5.1.
# hide: runs a command on a desktop of its own, where nothing it opens is seen and nobody's mouse or keyboard is used.
# The others drive the folder dialog that a program started by -Parent has open, through messages to that window only.
param([ValidateSet('hide', 'type', 'click', 'open')][string]$Do, [string]$Command, [int]$Parent, [string]$Path, [string]$Press = 'button', [int]$Wait = 900, [string]$Shot)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Desk {
  delegate bool Each(IntPtr window, IntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup { public int cb; public string a, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, b; public IntPtr c, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct Started { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr a, IntPtr b, int flags, uint access, IntPtr c);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string dir, ref Startup startup, out Started started);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out int code);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr extra);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, Each each, IntPtr extra);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, StringBuilder text);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static int Hidden(string line) {
    var name = "studio-test-" + Guid.NewGuid().ToString("N"); var desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desktop == IntPtr.Zero) throw new Exception("no desktop, error " + Marshal.GetLastWin32Error());
    var startup = new Startup { desktop = "winsta0\\" + name }; startup.cb = Marshal.SizeOf(startup); Started started; int code;
    if (!CreateProcess(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref startup, out started)) throw new Exception("not started, error " + Marshal.GetLastWin32Error());
    WaitForSingleObject(started.process, 600000); GetExitCodeProcess(started.process, out code); CloseDesktop(desktop); return code;
  }
  public static IntPtr Dialog(uint pid, IntPtr except) {
    var found = IntPtr.Zero;
    EnumWindows((window, extra) => {
      uint owner; GetWindowThreadProcessId(window, out owner); var name = new StringBuilder(64); GetClassName(window, name, 64);
      if (window == except || owner != pid || name.ToString() != "#32770" || !IsWindowVisible(window)) return true;
      found = window; return false;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr window) { var text = new StringBuilder(260); GetWindowText(window, text, 260); return text.ToString(); }
}
'@
if ($Do -eq 'hide') { exit [Desk]::Hidden($Command) }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
[void][Desk]::SetProcessDPIAware()
$said = [ordered]@{}
function Until($test, $ms) { $end = (Get-Date).AddMilliseconds($ms); while (!(& $test)) { if ((Get-Date) -gt $end) { return $false }; Start-Sleep -Milliseconds 40 }; $true }
$none = [IntPtr]::Zero; $pick = $null; $dialog = $none
[void](Until { $script:pick = Get-CimInstance Win32_Process -Filter "ParentProcessId=$Parent AND Name='powershell.exe'" | Where-Object { [string]$_.CommandLine -match '-Action pick' } | Select-Object -First 1; $script:pick } 15000)
if ($pick) { [void](Until { $script:dialog = [Desk]::Dialog($pick.ProcessId, $none); $script:dialog -ne $none } 15000) }
if ($dialog -eq $none) { '{"error":"no dialog"}'; exit 1 }
Start-Sleep -Milliseconds $Wait
$r = New-Object Desk+Rect; [void][Desk]::GetWindowRect($dialog, [ref]$r)
$said.at = "$($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T)"
$screen = [Windows.Forms.Screen]::AllScreens | Where-Object { $_.WorkingArea.Contains([Drawing.Rectangle]::FromLTRB($r.L, $r.T, $r.R, $r.B)) } | Select-Object -First 1
$said.screen = if ($screen) { $screen.Bounds.X } else { 'across' }
$said.title = [Desk]::Title($dialog)
$said.front = [Desk]::GetForegroundWindow() -eq $dialog
if ($Shot) {
  $bitmap = [Drawing.Bitmap]::new($r.R - $r.L, $r.B - $r.T); $g = [Drawing.Graphics]::FromImage($bitmap); $dc = $g.GetHdc()
  [void][Desk]::PrintWindow($dialog, $dc, 2); $g.ReleaseHdc($dc); $bitmap.Save($Shot); $g.Dispose(); $bitmap.Dispose()
}
$box = [Desk]::GetDlgItem($dialog, 1152); $button = [Desk]::GetDlgItem($dialog, 1)
function Item($name) {
  $ui = [Windows.Automation.AutomationElement]
  $both = [Windows.Automation.AndCondition]::new([Windows.Automation.PropertyCondition]::new($ui::NameProperty, $name), [Windows.Automation.PropertyCondition]::new($ui::ControlTypeProperty, [Windows.Automation.ControlType]::ListItem))
  $script:spot = $null
  if (!(Until { $script:spot = $ui::FromHandle($dialog).FindFirst('Descendants', $both); $script:spot } 5000)) { throw "not in the list: $name" }
  $spot
}
try {
  if ($Do -eq 'type') { foreach ($char in $Path.ToCharArray()) { [void][Desk]::PostMessage($box, 0x102, [IntPtr][int]$char, [IntPtr]1) } }
  if ($Do -eq 'click') { (Item (Split-Path $Path -Leaf)).GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select() }
  if ($Do -eq 'open') { (Item (Split-Path $Path -Leaf)).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 700 }
  Start-Sleep -Milliseconds 400
  $text = [Text.StringBuilder]::new(1024); [void][Desk]::SendMessage($box, 0xD, [IntPtr]1024, $text); $said.box = $text.ToString()
  if ($Press -eq 'enter') { [void][Desk]::PostMessage($box, 0x100, [IntPtr]13, [IntPtr]0x1C0001) } else { [void][Desk]::PostMessage($button, 0xF5, $none, $none) }
  $said.closed = Until { ![Desk]::IsWindowVisible($dialog) } 2500
} catch { $said.error = $_.Exception.Message }
if ([Desk]::IsWindowVisible($dialog)) {
  $message = [Desk]::Dialog($pick.ProcessId, $dialog) # Windows says itself that a path does not exist.
  if ($message -ne $none) { $said.message = $true; [void][Desk]::PostMessage($message, 0x10, $none, $none); Start-Sleep -Milliseconds 300 }
  [void][Desk]::PostMessage($dialog, 0x111, [IntPtr]2, $none); [void](Until { ![Desk]::IsWindowVisible($dialog) } 3000)
}
$said | ConvertTo-Json -Compress
