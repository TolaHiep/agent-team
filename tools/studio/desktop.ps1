param(
  [ValidateSet('install','start','stop','pick','ask','open')][string]$Action = 'start',
  [string]$NodePath,
  [string]$Nonce,
  [ValidateSet('open','create')][string]$PickFor = 'open',
  [string]$StartIn,
  [string]$Browser,
  [ValidatePattern('^[A-HJKMNP-Z2-9]{4}$')][string]$PageCode,
  [ValidatePattern('^127\.0\.0\.1:\d{1,5}$')][string]$StudioAddress,
  [switch]$Fixture,
  [string]$StateDir,
  [string]$ShortcutDirectory
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$step = switch ($Action) {
  'install' { 'cài lối tắt Agent Studio' }
  'stop' { 'dừng Agent Studio' }
  'pick' { 'chọn thư mục dự án' }
  'ask' { 'hỏi về trình duyệt' }
  default { 'mở Agent Studio' }
}
# Each step names its own code so the message says which step failed (AC-DESK-01).
$code = 'launcher_failed'
$nodeMessage = $null
try {
  if ($Action -eq 'pick') {
    $code = 'picker_failed'
    Add-Type -AssemblyName System.Windows.Forms
    $title = if ($PickFor -eq 'create') { 'Chọn thư mục cha để tạo dự án mới' } else { 'Chọn thư mục dự án có sẵn' }
    # Without the class Choose fails below and the old dialog takes over.
    try {
      Add-Type -Path (Join-Path $PSScriptRoot 'folder-picker.cs') -ReferencedAssemblies System.Windows.Forms
      [StudioFolderPicker]::Prepare()
    } catch { }
    # The dialog belongs to an invisible window that stays above the browser.
    $owner = New-Object System.Windows.Forms.Form
    $owner.ShowInTaskbar = $false
    $owner.StartPosition = 'CenterScreen'
    $owner.TopMost = $true
    $owner.Opacity = 0
    $owner.Show()
    try {
      $selected = [StudioFolderPicker]::Choose($owner.Handle, $title, $StartIn)
    } catch {
      # Compiling or the new dialog may be blocked on this machine; the old one needs neither.
      $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
      $dialog.Description = $title
      $dialog.ShowNewFolderButton = $false
      $dialog.SelectedPath = $StartIn
      $owner.Activate()
      $selected = $null
      if ($dialog.ShowDialog($owner) -eq 'OK') { $selected = $dialog.SelectedPath }
      $dialog.Dispose()
    }
    @{ nonce = $Nonce; path = $selected } | ConvertTo-Json -Compress
    $owner.Close(); $owner.Dispose()
    exit 0
  }
  if ($Action -eq 'ask') {
    $code = 'prompt_failed'
    Add-Type -Path (Join-Path $PSScriptRoot 'folder-picker.cs'), (Join-Path $PSScriptRoot 'browser-prompt.cs') -ReferencedAssemblies System.Windows.Forms, System.Drawing
    [StudioFolderPicker]::Prepare()
    $text = $Browser + ' trên máy này muốn dùng Agent Studio tại ' + $StudioAddress + '. Cho phép thì nơi đó xem và điều khiển được mọi dự án trong Studio.' + "`n`n" + 'Trình duyệt đang hiện mã:'
    $advice = 'Chỉ chọn Cho phép khi thanh địa chỉ của trình duyệt ghi đúng địa chỉ trên và trang hiện đúng mã này. Khác mã hoặc không thấy mã thì chọn Không.'
    $allow = [StudioBrowserPrompt]::Ask('Agent Studio', $text, $PageCode, $advice, 'Cho phép', 'Không')
    @{ nonce = $Nonce; allow = $allow } | ConvertTo-Json -Compress
    exit 0
  }
  if ($Action -eq 'open') {
    $code = 'browser_open_failed'
    $address = [Console]::In.ReadToEnd()
    if ($address -notmatch '^http://127\.0\.0\.1:\d+/#sessionId=[a-zA-Z0-9-]+&code=[a-f0-9]+$') { throw 'Invalid local URL' }
    Start-Process -FilePath $address
    exit 0
  }
  $code = 'node_missing'
  if (!$NodePath) { $NodePath = (Get-Command node.exe -ErrorAction Stop).Source }
  if (!(Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'Node is missing' }
  $script = Join-Path $PSScriptRoot 'desktop.mjs'
  $code = 'state_dir_denied'
  $storage = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.agent-studio'
  if ($StateDir) { $storage = [IO.Path]::GetFullPath($StateDir) }
  [IO.Directory]::CreateDirectory($storage) | Out-Null
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
  # Persist only the DACL; changing the SACL would require SeSecurityPrivilege.
  $access = [Security.AccessControl.AccessControlSections]::Access
  $dacl = [Security.AccessControl.DirectorySecurity]::new()
  $dacl.SetSecurityDescriptorSddlForm($acl.GetSecurityDescriptorSddlForm($access), $access)
  [IO.DirectoryInfo]::new($storage).SetAccessControl($dacl)
  if ($Action -eq 'install') {
    $code = 'shortcut_failed'
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    if ($ShortcutDirectory) {
      if (!$Fixture) { throw 'Alternate shortcut directory requires fixture mode' }
      $desktop = [IO.Path]::GetFullPath($ShortcutDirectory)
      [IO.Directory]::CreateDirectory($desktop) | Out-Null
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($entry in @(@('Agent Studio','start'), @('Agent Studio - Stop','stop'))) {
      $linkPath = Join-Path $desktop ($entry[0] + '.lnk')
      $step = 'cài lối tắt ' + $entry[0]
      $target = Join-Path $PSHOME 'powershell.exe'
      $arguments = '-NoProfile -WindowStyle Hidden -File "' + $PSCommandPath + '" -Action ' + $entry[1] + ' -NodePath "' + $NodePath + '"'
      if ($Fixture) { $arguments += ' -Fixture' }
      if ($StateDir) { $arguments += ' -StateDir "' + $storage + '"' }
      $link = $shell.CreateShortcut($linkPath)
      if (Test-Path -LiteralPath $linkPath) {
        if ($link.TargetPath -eq $target -and $link.Arguments -ceq $arguments -and $link.WorkingDirectory -eq $PSScriptRoot -and $link.WindowStyle -eq 7) { continue }
        throw 'Lối tắt đã tồn tại với cấu hình khác; giữ nguyên tệp hiện có.'
      }
      $link.TargetPath = $target
      $link.Arguments = $arguments
      $link.WorkingDirectory = $PSScriptRoot
      $link.WindowStyle = 7
      $link.Save()
    }
    exit 0
  }
  $code = 'node_start_failed'
  $info = [Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $NodePath
  $info.Arguments = '"' + $script + '"' + $(if ($Action -eq 'stop') { ' --stop' } else { '' })
  if ($Fixture) { $info.Arguments += ' --fixture' }
  if ($StateDir) { $info.Arguments += ' --state-dir "' + $storage + '"' }
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardError = $true
  $process = [Diagnostics.Process]::Start($info)
  $errorText = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { $nodeMessage = $errorText.Trim(); throw $nodeMessage }
} catch {
  $hint = switch ($Action) {
    'install' { 'Kiểm tra Node và quyền thư mục chứa lối tắt.' }
    'stop' { 'Kiểm tra phiên Agent Studio đang chạy và quyền thư mục trạng thái.' }
    'pick' { 'Kiểm tra quyền truy cập thư mục.' }
    default { 'Kiểm tra Node, cổng 4173 và quyền thư mục.' }
  }
  # desktop.mjs already prints its own step, code and hint.
  $message = if ($nodeMessage) { $nodeMessage } else { 'Không thể ' + $step + ' (mã ' + $code + '). ' + $hint + ' ' + $_.Exception.Message }
  # The page reports a failed dialog; a message box here would keep it waiting.
  if ($Fixture -or $Action -in 'pick', 'ask') { [Console]::Error.WriteLine($message) }
  else {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($message, 'Agent Studio') | Out-Null
  }
  exit 1
}
