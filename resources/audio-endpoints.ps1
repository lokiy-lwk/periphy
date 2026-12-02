# Periphy audio endpoint helper (Windows Core Audio via COM interop).
# Long-running: reads one command per line on stdin, writes one JSON line per reply.
#   list
#   volume <endpointId> <0..100>
#   mute <endpointId> <0|1>
# Only reads/writes Windows endpoint volume & mute; never talks to devices directly.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

namespace Periphy {
  [StructLayout(LayoutKind.Sequential)]
  public struct PROPERTYKEY { public Guid fmtid; public int pid; public PROPERTYKEY(Guid g, int p) { fmtid = g; pid = p; } }

  [StructLayout(LayoutKind.Explicit, Size = 24)]
  public struct PROPVARIANT { [FieldOffset(0)] public short vt; [FieldOffset(8)] public IntPtr p; }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out int count); int Item(int index, out IMMDevice device); }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    int OpenPropertyStore(int access, out IPropertyStore props);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    int GetState(out int state);
  }
  [Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    int GetCount(out int c);
    int GetAt(int i, out PROPERTYKEY k);
    int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
  }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr n);
    int UnregisterControlChangeNotify(IntPtr n);
    int GetChannelCount(out int c);
    int SetMasterVolumeLevel(float db, ref Guid ctx);
    int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
    int GetMasterVolumeLevel(out float db);
    int GetMasterVolumeLevelScalar(out float level);
    int SetChannelVolumeLevel(int ch, float db, ref Guid ctx);
    int SetChannelVolumeLevelScalar(int ch, float level, ref Guid ctx);
    int GetChannelVolumeLevel(int ch, out float db);
    int GetChannelVolumeLevelScalar(int ch, out float level);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }

  public static class Endpoints {
    static readonly PROPERTYKEY FriendlyName = new PROPERTYKEY(new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), 14);
    static readonly PROPERTYKEY InterfaceName = new PROPERTYKEY(new Guid("026e516e-b814-414b-83cd-856d6fef4822"), 2);
    // Underlying KS filter device path; contains "USB\VID_xxxx&PID_xxxx" for USB audio.
    static readonly PROPERTYKEY DevicePath = new PROPERTYKEY(new Guid("b3f8fa53-0004-438e-9003-51a46e139bfc"), 2);

    static string Prop(IPropertyStore ps, PROPERTYKEY key) {
      PROPVARIANT v;
      if (ps.GetValue(ref key, out v) != 0) return "";
      if (v.vt == 31 && v.p != IntPtr.Zero) return Marshal.PtrToStringUni(v.p);
      return "";
    }
    static string J(string s) {
      if (s == null) return "null";
      var sb = new StringBuilder("\"");
      foreach (char c in s) {
        if (c == '"' || c == '\\') sb.Append('\\').Append(c);
        else if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
        else sb.Append(c);
      }
      return sb.Append('"').ToString();
    }
    static IMMDeviceEnumerator E() { return (IMMDeviceEnumerator)(new MMDeviceEnumeratorCo()); }
    static IAudioEndpointVolume Vol(IMMDevice d) {
      Guid iid = typeof(IAudioEndpointVolume).GUID; object o;
      Marshal.ThrowExceptionForHR(d.Activate(ref iid, 23, IntPtr.Zero, out o));
      return (IAudioEndpointVolume)o;
    }
    static string DefaultId(IMMDeviceEnumerator e, int flow) {
      IMMDevice d; string id;
      if (e.GetDefaultAudioEndpoint(flow, 0, out d) != 0) return null;
      d.GetId(out id); return id;
    }
    public static string List() {
      var e = E();
      var sb = new StringBuilder("[");
      bool first = true;
      for (int flow = 0; flow < 2; flow++) {
        string def = DefaultId(e, flow);
        IMMDeviceCollection col;
        Marshal.ThrowExceptionForHR(e.EnumAudioEndpoints(flow, 1, out col));
        int n; col.GetCount(out n);
        for (int i = 0; i < n; i++) {
          IMMDevice d; col.Item(i, out d);
          string id; d.GetId(out id);
          IPropertyStore ps; d.OpenPropertyStore(0, out ps);
          float level = 0; bool mute = false;
          try { var v = Vol(d); v.GetMasterVolumeLevelScalar(out level); v.GetMute(out mute); } catch { }
          if (!first) sb.Append(',');
          first = false;
          sb.Append("{\"id\":").Append(J(id))
            .Append(",\"flow\":").Append(flow == 0 ? "\"render\"" : "\"capture\"")
            .Append(",\"name\":").Append(J(Prop(ps, FriendlyName)))
            .Append(",\"interfaceName\":").Append(J(Prop(ps, InterfaceName)))
            .Append(",\"devicePath\":").Append(J(Prop(ps, DevicePath)))
            .Append(",\"volume\":").Append(Math.Round(level * 100).ToString(System.Globalization.CultureInfo.InvariantCulture))
            .Append(",\"muted\":").Append(mute ? "true" : "false")
            .Append(",\"isDefault\":").Append(id == def ? "true" : "false").Append('}');
        }
      }
      return sb.Append(']').ToString();
    }
    public static void SetVolume(string id, float pct) {
      IMMDevice d; Marshal.ThrowExceptionForHR(E().GetDevice(id, out d));
      Guid g = Guid.Empty; Marshal.ThrowExceptionForHR(Vol(d).SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(1, pct / 100f)), ref g));
    }
    public static void SetMute(string id, bool m) {
      IMMDevice d; Marshal.ThrowExceptionForHR(E().GetDevice(id, out d));
      Guid g = Guid.Empty; Marshal.ThrowExceptionForHR(Vol(d).SetMute(m, ref g));
    }
  }
}
'@

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $parts = $line.Trim().Split(' ')
  try {
    switch ($parts[0]) {
      'list'   { $out = '{"ok":true,"endpoints":' + [Periphy.Endpoints]::List() + '}' }
      'volume' { [Periphy.Endpoints]::SetVolume($parts[1], [float]::Parse($parts[2], [System.Globalization.CultureInfo]::InvariantCulture)); $out = '{"ok":true}' }
      'mute'   { [Periphy.Endpoints]::SetMute($parts[1], $parts[2] -eq '1'); $out = '{"ok":true}' }
      default  { $out = '{"ok":false,"error":"unknown command"}' }
    }
  } catch {
    $msg = $_.Exception.Message -replace '\\', '\\' -replace '"', "'" -replace "[\r\n]", ' '
    $out = '{"ok":false,"error":"' + $msg + '"}'
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
