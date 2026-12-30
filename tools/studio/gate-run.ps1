# Runs the test command of a gate on this computer, see runHere in workflow.mjs. Standard input holds the program on its first
# line and the arguments, exactly as they are, on the rest. This process and everything it starts belong to one Windows job
# object that ends them all when this process ends, for whatever reason. Node ends it when Studio is gone.
# The answer is 200 plus the exit code of the tests (0 to 124), so no failure in here can look like a result.
$ErrorActionPreference = 'Stop'
$request = (New-Object IO.StreamReader ([Console]::OpenStandardInput()), ([Text.UTF8Encoding]::new($false))).ReadToEnd()
$program, $arguments = $request -split "`n", 2
if (-not $arguments) { exit 1 }
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class StudioGate {
  [StructLayout(LayoutKind.Sequential)] struct Limits {
    public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinimumSet, MaximumSet; public uint Processes; public UIntPtr Affinity; public uint Priority, Scheduling;
    public ulong Reads, Writes, Others, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr security, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  public static int Run(string program, string arguments) {
    var limits = new Limits { Flags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; the handle is not inherited.
    var job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)) || !AssignProcessToJobObject(job, GetCurrentProcess())) throw new Win32Exception();
    var start = new ProcessStartInfo(program, arguments) { UseShellExecute = false };
    start.EnvironmentVariables.Remove("PSModulePath"); // Added by PowerShell itself.
    using (var tests = Process.Start(start)) {
      tests.WaitForExit();
      return 200 + (tests.ExitCode >= 0 && tests.ExitCode <= 124 ? tests.ExitCode : 1);
    }
  }
}
'@
exit [StudioGate]::Run($program, $arguments)
