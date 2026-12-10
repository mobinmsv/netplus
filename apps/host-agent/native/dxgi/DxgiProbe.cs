// Standalone DXGI Desktop Duplication feasibility probe.
// Build: csc /unsafe /target:exe /out:.data\bench\DxgiProbe.exe .data\bench\DxgiProbe.cs
// This is a lab tool; it is not shipped.
using System;
using System.Runtime.InteropServices;

internal static class DxgiProbe
{
    private const int D3D11CreateDeviceBgraSupport = 0x20;
    private const uint DXGI_ERROR_WAIT_TIMEOUT = 0x887A0027;

    [StructLayout(LayoutKind.Sequential)]
    private struct Rational { public uint Numerator; public uint Denominator; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiModeDesc
    {
        public uint Width;
        public uint Height;
        public Rational RefreshRate;
        public int Format;
        public int ScanlineOrdering;
        public int Scaling;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DxgiOutputDesc
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
        public int AttachedToDesktop;
        public int Rotation;
        public IntPtr Monitor;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiOutduplDesc
    {
        public DxgiModeDesc ModeDesc;
        public int Rotation;
        public int DesktopImageInSystemMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DuplPointerPosition { public Point Position; public int Visible; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiOutduplFrameInfo
    {
        public long LastPresentTime;
        public long LastMouseUpdateTime;
        public uint AccumulatedFrames;
        public int RectsCoalesced;
        public int ProtectedContentMaskedOut;
        public DuplPointerPosition PointerPosition;
        public uint TotalMetadataBufferSize;
        public uint PointerShapeBufferSize;
    }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int EnumAdapters1Delegate(IntPtr self, uint index, out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int EnumOutputsDelegate(IntPtr self, uint index, out IntPtr output);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int GetOutputDescDelegate(IntPtr self, out DxgiOutputDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DuplicateOutputDelegate(IntPtr self, IntPtr device, out IntPtr duplication);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate void GetDuplDescDelegate(IntPtr self, out DxgiOutduplDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int AcquireNextFrameDelegate(IntPtr self, uint timeout, out DxgiOutduplFrameInfo info, out IntPtr resource);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int ReleaseFrameDelegate(IntPtr self);

    [DllImport("dxgi.dll")]
    private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
    [DllImport("d3d11.dll")]
    private static extern int D3D11CreateDevice(IntPtr adapter, int driverType, IntPtr software, uint flags, IntPtr featureLevels, uint featureLevelCount, uint sdkVersion, out IntPtr device, out int featureLevel, out IntPtr context);

    private static IntPtr Slot(IntPtr instance, int slot)
    {
        IntPtr vtable = Marshal.ReadIntPtr(instance);
        return Marshal.ReadIntPtr(vtable, slot * IntPtr.Size);
    }
    private static T GetDelegateForSlot<T>(IntPtr instance, int slot)
    {
        return (T)(object)Marshal.GetDelegateForFunctionPointer(Slot(instance, slot), typeof(T));
    }

    private static int Main()
    {
        Guid iidFactory = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        IntPtr factory = IntPtr.Zero, adapter = IntPtr.Zero, output = IntPtr.Zero, output1 = IntPtr.Zero, device = IntPtr.Zero, context = IntPtr.Zero, duplication = IntPtr.Zero;
        try
        {
            int hr = CreateDXGIFactory1(ref iidFactory, out factory);
            Console.WriteLine("CreateDXGIFactory1 hr=0x" + hr.ToString("x"));
            if (hr != 0) return 1;

            var enumAdapters = GetDelegateForSlot<EnumAdapters1Delegate>(factory, 12);
            hr = enumAdapters(factory, 0, out adapter);
            Console.WriteLine("EnumAdapters1(0) hr=0x" + hr.ToString("x"));
            if (hr != 0 || adapter == IntPtr.Zero) return 2;

            var enumOutputs = GetDelegateForSlot<EnumOutputsDelegate>(adapter, 7);
            hr = enumOutputs(adapter, 0, out output);
            Console.WriteLine("EnumOutputs(0) hr=0x" + hr.ToString("x"));
            if (hr != 0 || output == IntPtr.Zero) return 3;

            var getOutputDesc = GetDelegateForSlot<GetOutputDescDelegate>(output, 7);
            DxgiOutputDesc desc;
            hr = getOutputDesc(output, out desc);
            Console.WriteLine("Output desc hr=0x" + hr.ToString("x") + " name=" + desc.DeviceName + " rect=" + desc.Left + "," + desc.Top + " " + (desc.Right - desc.Left) + "x" + (desc.Bottom - desc.Top) + " attached=" + desc.AttachedToDesktop + " rotation=" + desc.Rotation + " monitor=0x" + desc.Monitor.ToInt64().ToString("x"));

            int featureLevel;
            hr = D3D11CreateDevice(adapter, 0, IntPtr.Zero, D3D11CreateDeviceBgraSupport, IntPtr.Zero, 0, 7, out device, out featureLevel, out context);
            Console.WriteLine("D3D11CreateDevice hr=0x" + hr.ToString("x") + " featureLevel=0x" + featureLevel.ToString("x"));
            if (hr != 0 || device == IntPtr.Zero) return 4;

            Guid iidOutput1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
            hr = Marshal.QueryInterface(output, ref iidOutput1, out output1);
            Console.WriteLine("QI IDXGIOutput1 hr=0x" + hr.ToString("x"));
            if (hr != 0) return 5;

            var duplicateOutput = GetDelegateForSlot<DuplicateOutputDelegate>(output1, 22);
            hr = duplicateOutput(output1, device, out duplication);
            Console.WriteLine("DuplicateOutput hr=0x" + hr.ToString("x"));
            if (hr != 0 || duplication == IntPtr.Zero) return 6;

            var getDuplDesc = GetDelegateForSlot<GetDuplDescDelegate>(duplication, 7);
            DxgiOutduplDesc duplDesc;
            getDuplDesc(duplication, out duplDesc);
            Console.WriteLine("Duplication desc mode=" + duplDesc.ModeDesc.Width + "x" + duplDesc.ModeDesc.Height + " format=" + duplDesc.ModeDesc.Format + " rotation=" + duplDesc.Rotation + " systemMemory=" + duplDesc.DesktopImageInSystemMemory);

            var acquire = GetDelegateForSlot<AcquireNextFrameDelegate>(duplication, 8);
            var release = GetDelegateForSlot<ReleaseFrameDelegate>(duplication, 14);
            for (int attempt = 0; attempt < 3; attempt++)
            {
                DxgiOutduplFrameInfo info;
                IntPtr resource;
                hr = acquire(duplication, 200, out info, out resource);
                Console.WriteLine("AcquireNextFrame(" + (attempt + 1) + ") hr=0x" + hr.ToString("x") + " present=" + info.LastPresentTime + " accumulated=" + info.AccumulatedFrames + " metadata=" + info.TotalMetadataBufferSize);
                if (resource != IntPtr.Zero) Marshal.Release(resource);
                if (hr == 0) release(duplication);
                if (hr != 0 && (uint)hr != DXGI_ERROR_WAIT_TIMEOUT) break;
            }
            Console.WriteLine("DXGI probe OK");
            return 0;
        }
        catch (Exception error)
        {
            Console.WriteLine("DXGI probe failed: " + error.Message);
            return 99;
        }
        finally
        {
            if (duplication != IntPtr.Zero) Marshal.Release(duplication);
            if (output1 != IntPtr.Zero) Marshal.Release(output1);
            if (output != IntPtr.Zero) Marshal.Release(output);
            if (adapter != IntPtr.Zero) Marshal.Release(adapter);
            if (factory != IntPtr.Zero) Marshal.Release(factory);
            if (context != IntPtr.Zero) Marshal.Release(context);
            if (device != IntPtr.Zero) Marshal.Release(device);
        }
    }
}
