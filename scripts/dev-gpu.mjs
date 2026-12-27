import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));

function getBestAdapter() {
  // Use DXGI's session-specific LUID, which Chromium accepts on Windows.
  const enumerate = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.Collections.Generic;',
    'using System.Runtime.InteropServices;',
    'public static class GraphicsAdapters {',
    '  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid id, out IntPtr factory);',
    '  [UnmanagedFunctionPointer(CallingConvention.StdCall)]',
    '  delegate int EnumerateAdapter(IntPtr factory, uint index, out IntPtr adapter);',
    '  [UnmanagedFunctionPointer(CallingConvention.StdCall)]',
    '  delegate int DescribeAdapter(IntPtr adapter, out Description description);',
    '  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]',
    '  struct Description {',
    '    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string Name;',
    '    public uint Vendor, Device, Subsystem, Revision;',
    '    public UIntPtr Dedicated, DedicatedSystem, Shared;',
    '    public uint LuidLow;',
    '    public int LuidHigh;',
    '    public uint Flags;',
    '  }',
    '  static IntPtr Slot(IntPtr instance, int index) {',
    '    return Marshal.ReadIntPtr(Marshal.ReadIntPtr(instance), index * IntPtr.Size);',
    '  }',
    '  public static string[] Hardware() {',
    '    Guid id = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");',
    '    IntPtr factory, adapter;',
    '    Marshal.ThrowExceptionForHR(CreateDXGIFactory1(ref id, out factory));',
    '    List<string> result = new List<string>();',
    '    try {',
    '      var enumerate = (EnumerateAdapter)Marshal.GetDelegateForFunctionPointer(Slot(factory, 12), typeof(EnumerateAdapter));',
    '      for (uint i = 0; enumerate(factory, i, out adapter) == 0; i++) {',
    '        try {',
    '          var describe = (DescribeAdapter)Marshal.GetDelegateForFunctionPointer(Slot(adapter, 10), typeof(DescribeAdapter));',
    '          Description description;',
    '          Marshal.ThrowExceptionForHR(describe(adapter, out description));',
    '          if (description.Flags == 0) result.Add(description.Name + "|" + description.LuidHigh + "," + description.LuidLow + "|" + description.Dedicated.ToUInt64());',
    '        } finally { Marshal.Release(adapter); }',
    '      }',
    '    } finally { Marshal.Release(factory); }',
    '    return result.ToArray();',
    '  }',
    '}',
    "'@",
    '[GraphicsAdapters]::Hardware()',
  ].join('\n');

  const result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', enumerate], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  return result.trim().split(/\r?\n/)
    .map(line => line.split('|'))
    .filter(([, luid, memory]) => /^-?\d+,\d+$/.test(luid) && Number.isFinite(Number(memory)))
    .sort((a, b) => Number(b[2]) - Number(a[2]))[0];
}

async function main() {
  if (process.platform !== 'win32') throw new Error('独显启动入口需要 Windows。');
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(directory => join(directory, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find(existsSync);
  if (!edge) throw new Error('找不到 Microsoft Edge。');
  if (!process.env.LOCALAPPDATA) throw new Error('找不到 Windows 本地应用数据目录。');

  const [name, luid] = getBestAdapter() ?? [];
  if (!luid) throw new Error('没有找到可用的硬件显卡。');

  const server = await createServer({ root, server: { host: '127.0.0.1' } });
  try {
    await server.listen();
    const url = server.resolvedUrls.local[0];
    const profile = join(process.env.LOCALAPPDATA, 'Happy-Christmas', 'Edge-GPU');
    const browser = spawn(edge, [
      '--no-first-run',
      '--user-data-dir=' + profile,
      '--use-adapter-luid=' + luid,
      '--app=' + url,
    ], { detached: true, stdio: 'ignore' });
    await once(browser, 'spawn');
    browser.unref();
    console.log('显卡：' + name);
    server.printUrls();
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, async () => {
        await server.close();
        process.exit(0);
      });
    }
  } catch (error) {
    await server.close();
    throw error;
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
