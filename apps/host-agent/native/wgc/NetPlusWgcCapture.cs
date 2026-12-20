// NetPlus Windows Graphics Capture helper.
//
// This is a real per-window Windows Graphics Capture (WGC) component, compiled
// from this source with the in-box .NET Framework C# compiler. It deliberately
// does not use PrintWindow, BitBlt or GDI as its capture path. The only fallback
// when WGC fails is on the Node agent side, and it is labelled separately.
//
// Security boundary:
//   * The agent starts this process with an HWND it obtained from the process it
//     launched. The browser never supplies an HWND, executable, path or pipe.
//   * The helper accepts only a window handle, the expected owner PID, a named
//     pipe name, and bounded numeric capture settings.
//   * The helper verifies the window belongs to the expected PID before capture.
//   * It streams only to a local named pipe owned by the same user session.
//
// Protocol (little-endian):
//   u32 headerLength | u32 payloadLength | UTF-8 JSON header | payload bytes
// JSON headers are {"type":"ready"|"frame"|"status"|"closed"|"error", ...}.
// Frames carry a compact RGB payload (BGR channels are converted in the
// helper). A payload length of zero is a status message.

using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

internal static partial class NetPlusWgcCapture
{
    private const string HelperVersion = "1.0.0";
    private const int PixelFormatBgra8 = 87;
    private const uint D3D11CreateDeviceBgraSupport = 0x20;
    private const int D3D11MapRead = 2;
    private const int D3D11UsageStaging = 3;
    private const uint D3D11CpuAccessRead = 0x10000;
    private const int DefaultFps = 30;
    private const int PipeConnectTimeoutMs = 5000;
    private const int MaxFramePayload = 64 * 1024 * 1024;

    [StructLayout(LayoutKind.Sequential)]
    private struct SizeInt32
    {
        public int Width;
        public int Height;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct D3D11Texture2DDesc
    {
        public uint Width;
        public uint Height;
        public uint MipLevels;
        public uint ArraySize;
        public int Format;
        public uint SampleCount;
        public uint SampleQuality;
        public int Usage;
        public uint BindFlags;
        public uint CPUAccessFlags;
        public uint MiscFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct D3D11MappedSubresource
    {
        public IntPtr Data;
        public uint RowPitch;
        public uint DepthPitch;
    }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int CreateTexture2DDelegate(IntPtr self, ref D3D11Texture2DDesc desc, IntPtr initialData, out IntPtr texture);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate void GetDescDelegate(IntPtr self, out D3D11Texture2DDesc desc);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate void CopyResourceDelegate(IntPtr self, IntPtr destination, IntPtr source);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int MapDelegate(IntPtr self, IntPtr resource, uint subresource, int mapType, uint flags, out D3D11MappedSubresource mapped);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate void UnmapDelegate(IntPtr self, IntPtr resource, uint subresource);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiGetInterfaceDelegate(IntPtr self, ref Guid iid, out IntPtr result);

    [ComImport, Guid("79c3f95b-31f7-4ec2-a464-632ef5d30760"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureItem
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int get_DisplayName(out IntPtr name);
        [PreserveSig] int get_Size(out SizeInt32 size);
        [PreserveSig] int add_Closed(IntPtr handler, out long token);
        [PreserveSig] int remove_Closed(long token);
    }

    [ComImport, Guid("3628e81b-3cac-4c60-b7f4-23ce0e0c3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureItemInterop
    {
        [PreserveSig] int CreateForWindow(IntPtr hwnd, ref Guid iid, out IntPtr item);
        [PreserveSig] int CreateForMonitor(IntPtr monitor, ref Guid iid, out IntPtr item);
    }

    [ComImport, Guid("589b103f-6bbc-5df5-a991-02e28b3b66d5"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDirect3D11CaptureFramePoolStatics2
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int CreateFreeThreaded(IntPtr device, int pixelFormat, int numberOfBuffers, SizeInt32 size, out IntPtr pool);
    }

    [ComImport, Guid("24eb6d22-1975-422e-82e7-780dbd8ddf24"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDirect3D11CaptureFramePool
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int Recreate(IntPtr device, int pixelFormat, int numberOfBuffers, SizeInt32 size);
        [PreserveSig] int TryGetNextFrame(out IntPtr frame);
        [PreserveSig] int add_FrameArrived(IntPtr handler, out long token);
        [PreserveSig] int remove_FrameArrived(long token);
        [PreserveSig] int CreateCaptureSession(IntPtr item, out IntPtr session);
    }

    [ComImport, Guid("814e42a9-f70f-4ad7-939b-fddcc6eb880d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureSession
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int StartCapture();
    }

    [ComImport, Guid("2c39ae40-7d2e-5044-804e-8b6799d4cf9e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureSession2
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int get_IsCursorCaptureEnabled(out bool value);
        [PreserveSig] int put_IsCursorCaptureEnabled(bool value);
    }

    [ComImport, Guid("f2cdd966-22ae-5ea1-9596-3a289344c3be"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureSession3
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int get_IsBorderRequired(out bool value);
        [PreserveSig] int put_IsBorderRequired(bool value);
    }

    [ComImport, Guid("fa50c623-38da-4b32-acf3-fa9734ad800e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDirect3D11CaptureFrame
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int get_Surface(out IntPtr surface);
        [PreserveSig] int get_SystemRelativeTime(out long time);
        [PreserveSig] int get_ContentSize(out SizeInt32 size);
    }

    [ComImport, Guid("30d5a829-7fa4-4026-83bb-d75bae4ea99e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IClosable
    {
        [PreserveSig] int GetIids(out uint iidCount, out IntPtr iids);
        [PreserveSig] int GetRuntimeClassName(out IntPtr className);
        [PreserveSig] int GetTrustLevel(out int trustLevel);
        [PreserveSig] int Close();
    }

    [DllImport("combase.dll", CharSet = CharSet.Unicode)]
    private static extern int WindowsCreateString(string source, int length, out IntPtr hstring);

    [DllImport("combase.dll")]
    private static extern int WindowsDeleteString(IntPtr hstring);

    [DllImport("combase.dll")]
    private static extern int RoGetActivationFactory(IntPtr activatableClassId, ref Guid iid, out IntPtr factory);

    [DllImport("d3d11.dll")]
    private static extern int D3D11CreateDevice(IntPtr adapter, int driverType, IntPtr software, uint flags, IntPtr featureLevels, uint featureLevelCount, uint sdkVersion, out IntPtr device, out int featureLevel, out IntPtr context);

    [DllImport("d3d11.dll")]
    private static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);

    // ---- DXGI Desktop Duplication -----------------------------------------
    private const uint DxgiErrorWaitTimeout = 0x887A0027;
    private const uint DxgiErrorAccessLost = 0x887A0026;
    private const uint DxgiErrorAccessDenied = 0x887A002B;
    private const uint DxgiErrorUnsupported = 0x887A0004;
    private const int DxgiFormatBgra8 = 87;
    private const int DxgiRotationIdentity = 1;

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiRational { public uint Numerator; public uint Denominator; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiModeDesc
    {
        public uint Width;
        public uint Height;
        public DxgiRational RefreshRate;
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
    private struct DxgiPoint { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiPointerPosition { public DxgiPoint Position; public int Visible; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiOutduplFrameInfo
    {
        public long LastPresentTime;
        public long LastMouseUpdateTime;
        public uint AccumulatedFrames;
        public int RectsCoalesced;
        public int ProtectedContentMaskedOut;
        public DxgiPointerPosition PointerPosition;
        public uint TotalMetadataBufferSize;
        public uint PointerShapeBufferSize;
    }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiEnumAdapters1Delegate(IntPtr self, uint index, out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiEnumOutputsDelegate(IntPtr self, uint index, out IntPtr output);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiGetOutputDescDelegate(IntPtr self, out DxgiOutputDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiDuplicateOutputDelegate(IntPtr self, IntPtr device, out IntPtr duplication);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate void DxgiGetDuplDescDelegate(IntPtr self, out DxgiOutduplDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiAcquireNextFrameDelegate(IntPtr self, uint timeout, out DxgiOutduplFrameInfo info, out IntPtr resource);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiReleaseFrameDelegate(IntPtr self);

    [DllImport("dxgi.dll")]
    private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);

    private sealed class DxgiState
    {
        public IntPtr Factory;
        public IntPtr Adapter;
        public IntPtr Output;
        public IntPtr Output1;
        public IntPtr Device;
        public IntPtr Context;
        public IntPtr Duplication;
        public IntPtr StagingTexture;
        public int StagingWidth;
        public int StagingHeight;
        public DxgiOutduplDesc Desc;
        public readonly CaptureState Buffer = new CaptureState();
        public DxgiAcquireNextFrameDelegate Acquire;
        public DxgiReleaseFrameDelegate ReleaseFrame;
        public DxgiGetDuplDescDelegate GetDesc;
        public Stopwatch SinceLastSent = Stopwatch.StartNew();
        public DxgiDirtyRectsDelegate DirtyRects;
        public DxgiMoveRectsDelegate MoveRects;
        public DxgiCopySubresourceDelegate CopySubresource;
        public IntPtr Meta;
        public int MetaSize;
        public IntPtr PartialStaging;
        public int PartialWidth;
        public int PartialHeight;
        public byte[] CropBuffer;
        public int CropWidth;
        public int CropHeight;
        public int FullIntervalMs = 2000;
        public Stopwatch SinceLastFull = Stopwatch.StartNew();
        public bool[] TileMask;
        public int TileCols;
        public int TileRows;
    }

    private sealed class Options
    {
        public IntPtr Hwnd;
        public IntPtr Monitor;
        public int Pid;
        public string PipeName;
        public int Fps = DefaultFps;
        public bool Cursor;
        public bool Verbose;
        public bool Dedup = true;
        public bool Dxgi;
        public bool Partial;
        public int FullIntervalMs = 2000;
    }

    private sealed class CaptureState
    {
        public IntPtr Device;
        public IntPtr Context;
        public IntPtr GraphicsDevice;
        public IntPtr Item;
        public IntPtr Pool;
        public IntPtr Session;
        public IntPtr StagingTexture;
        public int StagingWidth;
        public int StagingHeight;
        public SizeInt32 ItemSize;
        public CreateTexture2DDelegate CreateTexture2D;
        public CopyResourceDelegate CopyResource;
        public MapDelegate Map;
        public UnmapDelegate Unmap;
        public uint LastFrameHash;
        public bool HasLastFrameHash;
        // Reused across frames: a 1600x900 frame allocates 4.3 MB per call
        // otherwise, which dominates the helper on a low-end CPU.
        public byte[] RgbBuffer;
        public int BufferWidth;
        public int BufferHeight;
        // Bulk copy of the mapped staging surface; see CopyToRgb.
        public byte[] StagingCopy;
    }

    private static int Main(string[] args)
    {
        Options options;
        try { options = ParseArguments(args); }
        catch (ArgumentException error)
        {
            Console.Error.WriteLine(error.Message);
            return 2;
        }
        if (options.Verbose) Console.Error.WriteLine("[wgc] helper " + HelperVersion + " starting hwnd=0x" + options.Hwnd.ToInt64().ToString("x") + " pid=" + options.Pid);

        NamedPipeClientStream pipe = null;
        try
        {
            if (options.Dxgi)
            {
                if (options.Monitor == IntPtr.Zero || options.Hwnd != IntPtr.Zero || options.Pid > 0)
                    throw new ArgumentException("--dxgi requires --monitor and rejects --hwnd/--pid");
                return CaptureDxgi(options);
            }

            if (options.Monitor == IntPtr.Zero)
            {
                bool validWindow = IsWindow(options.Hwnd);
                if (options.Verbose) Console.Error.WriteLine("[wgc] IsWindow=" + validWindow + " hwndInt=" + options.Hwnd.ToInt64());
                if (!validWindow)
                {
                    Console.Error.WriteLine("target window is not valid");
                    return 3;
                }
                uint owner;
                GetWindowThreadProcessId(options.Hwnd, out owner);
                if (owner != (uint)options.Pid)
                {
                    Console.Error.WriteLine("target window does not belong to the expected process");
                    return 3;
                }
                if (options.Verbose) Console.Error.WriteLine("[wgc] window validation passed");
            }

            return Capture(options);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("capture helper failed: " + error.Message);
            return 1;
        }
        finally
        {
            if (pipe != null)
            {
                try { pipe.Dispose(); } catch { }
            }
        }
    }

    private static Options ParseArguments(string[] args)
    {
        Options options = new Options();
        for (int i = 0; i < args.Length; i++)
        {
            string name = args[i];
            string value = i + 1 < args.Length ? args[i + 1] : null;
            if (value == null) throw new ArgumentException("missing value for " + name);
            i++;
            switch (name)
            {
                case "--hwnd":
                    long hwnd;
                    if (!long.TryParse(value, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out hwnd) &&
                        !long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out hwnd))
                        throw new ArgumentException("invalid hwnd");
                    options.Hwnd = new IntPtr(hwnd);
                    break;
                case "--pid":
                    options.Pid = int.Parse(value, CultureInfo.InvariantCulture);
                    break;
                case "--dxgi":
                    options.Dxgi = value == "1";
                    break;
                case "--partial":
                    options.Partial = value == "1";
                    break;
                case "--full-interval":
                    options.FullIntervalMs = Math.Max(250, Math.Min(10000, int.Parse(value, CultureInfo.InvariantCulture)));
                    break;
                case "--monitor":
                    long monitor;
                    if (!long.TryParse(value, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out monitor) &&
                        !long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out monitor))
                        throw new ArgumentException("invalid monitor");
                    options.Monitor = new IntPtr(monitor);
                    break;
                case "--pipe":
                    if (value.Length < 1 || value.Length > 200 || value.IndexOfAny(new[] { '\\', '/' }) >= 0)
                        throw new ArgumentException("invalid pipe name");
                    options.PipeName = value;
                    break;
                case "--fps":
                    options.Fps = Math.Max(1, Math.Min(60, int.Parse(value, CultureInfo.InvariantCulture)));
                    break;
                case "--cursor":
                    options.Cursor = value == "1";
                    break;
                case "--verbose":
                    options.Verbose = value == "1";
                    break;
                case "--dedup":
                    options.Dedup = value != "0";
                    break;
                default:
                    throw new ArgumentException("unknown argument " + name);
            }
        }
        bool hasWindow = options.Hwnd != IntPtr.Zero && options.Pid > 0;
        bool hasMonitor = options.Monitor != IntPtr.Zero;
        if ((!hasWindow && !hasMonitor) || (hasWindow && hasMonitor) || string.IsNullOrEmpty(options.PipeName))
            throw new ArgumentException("usage: --hwnd <handle> --pid <pid> --pipe <name> | --monitor <handle> --pipe <name> [--fps 20] [--cursor 0]");
        return options;
    }

    private static int Capture(Options options)
    {
        CaptureState state = new CaptureState();
        Stream pipe = null;
        try
        {
            state.Device = CreateD3DDevice(out state.Context, out state.GraphicsDevice);
            state.CreateTexture2D = (CreateTexture2DDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Device, 5), typeof(CreateTexture2DDelegate));
            state.CopyResource = (CopyResourceDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 47), typeof(CopyResourceDelegate));
            state.Map = (MapDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 14), typeof(MapDelegate));
            state.Unmap = (UnmapDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 15), typeof(UnmapDelegate));

            CreateSession(state, options);
            if (options.Verbose) Console.Error.WriteLine("[wgc] session started size=" + state.ItemSize.Width + "x" + state.ItemSize.Height);

            NamedPipeClientStream pipeClient = new NamedPipeClientStream(".", options.PipeName, PipeDirection.Out, PipeOptions.None);
            try { pipeClient.Connect(PipeConnectTimeoutMs); }
            catch (Exception)
            {
                Console.Error.WriteLine("capture pipe connection timed out");
                return 5;
            }
            pipe = pipeClient;
            if (options.Verbose) Console.Error.WriteLine("[wgc] pipe connected");

            string readyTarget = options.Monitor != IntPtr.Zero
                ? "\"pid\":0,\"hwnd\":\"0x0\",\"monitor\":\"0x" + options.Monitor.ToInt64().ToString("x") + "\""
                : "\"pid\":" + options.Pid + ",\"hwnd\":\"0x" + options.Hwnd.ToInt64().ToString("x") + "\"";
            WriteMessage(pipe, "{\"type\":\"ready\",\"source\":\"wgc\",\"version\":\"" + HelperVersion + "\",\"width\":" + state.ItemSize.Width + ",\"height\":" + state.ItemSize.Height + ",\"format\":\"rgb\"," + readyTarget + ",\"cursorEmbedded\":" + (options.Cursor ? "true" : "false") + "}", null);

            long sequence = 0;
            double minFrameIntervalMs = 1000.0 / options.Fps;
            Stopwatch sinceLastFrame = Stopwatch.StartNew();
            Stopwatch sinceLastSent = Stopwatch.StartNew();
            Stopwatch sinceSizeCheck = Stopwatch.StartNew();
            string lastState = "running";

            while (true)
            {
                if (options.Monitor == IntPtr.Zero)
                {
                    if (!IsWindow(options.Hwnd))
                    {
                        WriteMessage(pipe, "{\"type\":\"closed\",\"reason\":\"window_destroyed\"}", null);
                        return 0;
                    }
                    if (IsIconic(options.Hwnd) || !IsWindowVisible(options.Hwnd))
                    {
                        if (lastState != "minimized")
                        {
                            lastState = "minimized";
                            WriteMessage(pipe, "{\"type\":\"status\",\"state\":\"minimized\"}", null);
                        }
                        Thread.Sleep(150);
                        continue;
                    }
                }
                if (lastState != "running")
                {
                    lastState = "running";
                    WriteMessage(pipe, "{\"type\":\"status\",\"state\":\"running\"}", null);
                }

                if (sinceSizeCheck.ElapsedMilliseconds >= 500)
                {
                    SizeInt32 current;
                    int sizeHr = GetItemSize(state.Item, out current);
                    if (sizeHr == 0 && (current.Width != state.ItemSize.Width || current.Height != state.ItemSize.Height) && current.Width > 0 && current.Height > 0)
                    {
                        int recreateHr = RecreatePool(state, current);
                        if (recreateHr != 0)
                        {
                            WriteMessage(pipe, "{\"type\":\"error\",\"code\":\"wgc_recreate_failed\",\"hr\":\"0x" + recreateHr.ToString("x") + "\"}", null);
                            return 6;
                        }
                    }
                    sinceSizeCheck.Restart();
                }

                IntPtr framePtr;
                int hr = TryGetNextFrame(state.Pool, out framePtr);
                if (hr != 0)
                {
                    WriteMessage(pipe, "{\"type\":\"error\",\"code\":\"wgc_frame_failed\",\"hr\":\"0x" + hr.ToString("x") + "\"}", null);
                    return 7;
                }
                if (framePtr == IntPtr.Zero)
                {
                    Thread.Sleep(4);
                    continue;
                }

                try
                {
                    if (sinceLastFrame.Elapsed.TotalMilliseconds < minFrameIntervalMs)
                    {
                        Thread.Sleep(2);
                        continue;
                    }

                    if (options.Verbose) Console.Error.WriteLine("[wgc] frame ptr=0x" + framePtr.ToInt64().ToString("x"));
                    byte[] pixels;
                    int width;
                    int height;
                    uint frameHash;
                    bool forceSend = sinceLastSent.ElapsedMilliseconds >= 2000;
                    int captureHr = ReadFrame(state, framePtr, options, forceSend, out pixels, out width, out height, out frameHash);
                    if (captureHr != 0)
                    {
                        WriteMessage(pipe, "{\"type\":\"error\",\"code\":\"wgc_copy_failed\",\"hr\":\"0x" + captureHr.ToString("x") + "\"}", null);
                        return 8;
                    }
                    if (pixels == null || pixels.Length == 0 || pixels.Length > MaxFramePayload)
                    {
                        if (options.Verbose) Console.Error.WriteLine("[wgc] frame unchanged");
                        sinceLastFrame.Restart();
                        continue;
                    }
                    state.LastFrameHash = frameHash;
                    state.HasLastFrameHash = true;

                    sequence++;
                    if (options.Verbose) Console.Error.WriteLine("[wgc] send frame " + sequence + " " + width + "x" + height + " bytes=" + pixels.Length + " after " + (long)sinceLastFrame.ElapsedMilliseconds + "ms");
                    string header = "{\"type\":\"frame\",\"seq\":" + sequence + ",\"width\":" + width + ",\"height\":" + height + ",\"format\":\"rgb\",\"stride\":" + (width * 3) + "}";
                    WriteMessage(pipe, header, pixels);
                    sinceLastFrame.Restart();
                    sinceLastSent.Restart();
                }
                finally
                {
                    CloseFrame(framePtr);
                }
            }
        }
        finally
        {
            if (pipe != null) { try { pipe.Dispose(); } catch { } }
            CloseState(state);
        }
    }

    private static void CreateSession(CaptureState state, Options options)
    {
        Guid iidInterop = new Guid("3628e81b-3cac-4c60-b7f4-23ce0e0c3356");
        IntPtr factory = Activate("Windows.Graphics.Capture.GraphicsCaptureItem", iidInterop);
        try
        {
            if (options.Verbose) Console.Error.WriteLine("[wgc] item factory activated");
            IntPtr itemPtr;
            Guid iidItem = new Guid("79c3f95b-31f7-4ec2-a464-632ef5d30760");
            IGraphicsCaptureItemInterop interop = (IGraphicsCaptureItemInterop)Marshal.GetObjectForIUnknown(factory);
            int hr = options.Monitor != IntPtr.Zero
                ? interop.CreateForMonitor(options.Monitor, ref iidItem, out itemPtr)
                : interop.CreateForWindow(options.Hwnd, ref iidItem, out itemPtr);
            if (hr != 0) throw new InvalidOperationException((options.Monitor != IntPtr.Zero ? "CreateForMonitor" : "CreateForWindow") + " failed 0x" + hr.ToString("x"));
            state.Item = itemPtr;
            if (options.Verbose) Console.Error.WriteLine("[wgc] capture item created");
            SizeInt32 size;
            hr = GetItemSize(itemPtr, out size);
            if (hr != 0 || size.Width < 2 || size.Height < 2)
                throw new InvalidOperationException("window has no capturable size");
            state.ItemSize = size;
            if (options.Verbose) Console.Error.WriteLine("[wgc] item size " + size.Width + "x" + size.Height);

            Guid iidPoolStatics = new Guid("589b103f-6bbc-5df5-a991-02e28b3b66d5");
            IntPtr staticsPtr = Activate("Windows.Graphics.Capture.Direct3D11CaptureFramePool", iidPoolStatics);
            try
            {
                IDirect3D11CaptureFramePoolStatics2 statics = (IDirect3D11CaptureFramePoolStatics2)Marshal.GetObjectForIUnknown(staticsPtr);
                IntPtr poolPtr;
                hr = statics.CreateFreeThreaded(state.GraphicsDevice, PixelFormatBgra8, 2, size, out poolPtr);
                if (hr != 0) throw new InvalidOperationException("CreateFreeThreaded failed 0x" + hr.ToString("x"));
                state.Pool = poolPtr;
            }
            finally { Marshal.Release(staticsPtr); }
            if (options.Verbose) Console.Error.WriteLine("[wgc] frame pool created");

            IntPtr sessionPtr;
            hr = CreateCaptureSession(state.Pool, state.Item, out sessionPtr);
            if (hr != 0) throw new InvalidOperationException("CreateCaptureSession failed 0x" + hr.ToString("x"));
            state.Session = sessionPtr;
            if (options.Verbose) Console.Error.WriteLine("[wgc] capture session created");

            if (options.Cursor)
            {
                Guid iidSession2 = new Guid("2c39ae40-7d2e-5044-804e-8b6799d4cf9e");
                IntPtr session2Ptr;
                if (Marshal.QueryInterface(sessionPtr, ref iidSession2, out session2Ptr) == 0)
                {
                    try
                    {
                        IGraphicsCaptureSession2 session2 = (IGraphicsCaptureSession2)Marshal.GetObjectForIUnknown(session2Ptr);
                        session2.put_IsCursorCaptureEnabled(true);
                    }
                    finally { Marshal.Release(session2Ptr); }
                }
            }
            else
            {
                Guid iidSession2 = new Guid("2c39ae40-7d2e-5044-804e-8b6799d4cf9e");
                IntPtr session2Ptr;
                if (Marshal.QueryInterface(sessionPtr, ref iidSession2, out session2Ptr) == 0)
                {
                    try
                    {
                        IGraphicsCaptureSession2 session2 = (IGraphicsCaptureSession2)Marshal.GetObjectForIUnknown(session2Ptr);
                        session2.put_IsCursorCaptureEnabled(false);
                    }
                    finally { Marshal.Release(session2Ptr); }
                }
            }

            // The yellow WGC border is an operating-system indicator. Desktop
            // apps may turn it off on Windows 11; if the OS refuses, capture
            // still proceeds with the system border.
            Guid iidSession3 = new Guid("f2cdd966-22ae-5ea1-9596-3a289344c3be");
            IntPtr session3Ptr;
            if (Marshal.QueryInterface(sessionPtr, ref iidSession3, out session3Ptr) == 0)
            {
                try
                {
                    IGraphicsCaptureSession3 session3 = (IGraphicsCaptureSession3)Marshal.GetObjectForIUnknown(session3Ptr);
                    session3.put_IsBorderRequired(false);
                }
                finally { Marshal.Release(session3Ptr); }
            }

            hr = ((IGraphicsCaptureSession)Marshal.GetObjectForIUnknown(sessionPtr)).StartCapture();
            if (hr != 0) throw new InvalidOperationException("StartCapture failed 0x" + hr.ToString("x"));
        }
        finally { Marshal.Release(factory); }
    }

    private static int RecreatePool(CaptureState state, SizeInt32 size)
    {
        IDirect3D11CaptureFramePool pool = (IDirect3D11CaptureFramePool)Marshal.GetObjectForIUnknown(state.Pool);
        int hr = pool.Recreate(state.GraphicsDevice, PixelFormatBgra8, 2, size);
        if (hr == 0)
        {
            state.ItemSize = size;
            state.StagingWidth = 0;
            state.StagingHeight = 0;
        }
        return hr;
    }

    private static int ReadFrame(CaptureState state, IntPtr framePtr, Options options, bool forceSend, out byte[] pixels, out int width, out int height, out uint frameHash)
    {
        pixels = null;
        width = 0;
        height = 0;
        frameHash = 0;

        IDirect3D11CaptureFrame frame = (IDirect3D11CaptureFrame)Marshal.GetObjectForIUnknown(framePtr);
        IntPtr surfacePtr;
        int hr = frame.get_Surface(out surfacePtr);
        if (hr != 0) return hr;
        try
        {
            Guid iidAccess = new Guid("a9b3d012-3df2-4ee3-b8d1-8695f457d3c1");
            IntPtr accessPtr;
            hr = Marshal.QueryInterface(surfacePtr, ref iidAccess, out accessPtr);
            if (hr != 0) return hr;
            try
            {
                DxgiGetInterfaceDelegate getInterface = (DxgiGetInterfaceDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(accessPtr, 3), typeof(DxgiGetInterfaceDelegate));
                Guid iidTexture2D = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                IntPtr texturePtr;
                hr = getInterface(accessPtr, ref iidTexture2D, out texturePtr);
                if (hr != 0) return hr;
                try
                {
                    D3D11Texture2DDesc desc;
                    GetDescDelegate getDesc = (GetDescDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(texturePtr, 10), typeof(GetDescDelegate));
                    getDesc(texturePtr, out desc);
                    if (options.Verbose) Console.Error.WriteLine("[wgc] surface texture ptr=0x" + texturePtr.ToInt64().ToString("x") + " size=" + desc.Width + "x" + desc.Height);
                    if (desc.Width < 2 || desc.Height < 2) return unchecked((int)0x80070057);

                    if (state.StagingTexture == IntPtr.Zero || state.StagingWidth != (int)desc.Width || state.StagingHeight != (int)desc.Height)
                    {
                        if (state.StagingTexture != IntPtr.Zero)
                        {
                            Marshal.Release(state.StagingTexture);
                            state.StagingTexture = IntPtr.Zero;
                        }
                        D3D11Texture2DDesc stagingDesc = new D3D11Texture2DDesc();
                        stagingDesc.Width = desc.Width;
                        stagingDesc.Height = desc.Height;
                        stagingDesc.MipLevels = 1;
                        stagingDesc.ArraySize = 1;
                        stagingDesc.Format = PixelFormatBgra8;
                        stagingDesc.SampleCount = 1;
                        stagingDesc.Usage = D3D11UsageStaging;
                        stagingDesc.CPUAccessFlags = D3D11CpuAccessRead;
                        IntPtr staging;
                        hr = state.CreateTexture2D(state.Device, ref stagingDesc, IntPtr.Zero, out staging);
                        if (hr != 0) return hr;
                        state.StagingTexture = staging;
                        state.StagingWidth = (int)desc.Width;
                        state.StagingHeight = (int)desc.Height;
                    }

                    state.CopyResource(state.Context, state.StagingTexture, texturePtr);
                    D3D11MappedSubresource mapped;
                    hr = state.Map(state.Context, state.StagingTexture, 0, D3D11MapRead, 0, out mapped);
                    if (hr != 0) return hr;
                    try
                    {
                        width = (int)desc.Width;
                        height = (int)desc.Height;
                        Stopwatch copyWatch = Stopwatch.StartNew();
                        pixels = CopyToRgb(state, mapped, width, height, options, forceSend, out frameHash);
                        if (options.Verbose) Console.Error.WriteLine("[wgc] copy+hash " + copyWatch.ElapsedMilliseconds + "ms");
                        return 0;
                    }
                    finally
                    {
                        state.Unmap(state.Context, state.StagingTexture, 0);
                    }
                }
                finally { Marshal.Release(texturePtr); }
            }
            finally { Marshal.Release(accessPtr); }
        }
        finally { Marshal.Release(surfacePtr); }
    }

    /// <summary>
    /// Copies a BGRA D3D11 staging surface into a compact RGB byte array. The
    /// Node agent encodes JPEG/WebP with sharp, which is substantially faster
    /// than GDI+ on the low-end CPUs this helper targets. Alpha is discarded:
    /// WGC window captures are opaque and JPEG has no alpha channel anyway.
    /// </summary>
    private static unsafe byte[] CopyToRgb(CaptureState state, D3D11MappedSubresource mapped, int width, int height, Options options, bool forceSend, out uint frameHash)
    {
        int bundle = width * height * 3;
        if (bundle <= 0 || bundle > MaxFramePayload) throw new InvalidOperationException("frame is too large");
        if (state.RgbBuffer == null || state.BufferWidth != width || state.BufferHeight != height)
        {
            state.RgbBuffer = new byte[bundle];
            state.BufferWidth = width;
            state.BufferHeight = height;
        }

        // Mapped D3D11 staging memory is uncached on some drivers, so per-byte
        // reads there cost hundreds of nanoseconds. Copy it once with the bulk
        // copier, then hash and convert from cacheable RAM. On the acceptance
        // host this cut copy+convert from 400-700 ms to a few ms.
        int pitch = (int)mapped.RowPitch;
        long mappedBytes = (long)pitch * height;
        if (mappedBytes <= 0 || mappedBytes > int.MaxValue) throw new InvalidOperationException("frame is too large");
        int copyBytes = (int)mappedBytes;
        if (state.StagingCopy == null || state.StagingCopy.Length < copyBytes) state.StagingCopy = new byte[copyBytes];
        Marshal.Copy(mapped.Data, state.StagingCopy, 0, copyBytes);
        fixed (byte* source = state.StagingCopy)
        {
            uint hash = 2166136261;
            for (int y = 0; y < height; y++)
            {
                byte* row = source + y * pitch;
                for (int x = 0; x < width; x += 4)
                {
                    int offset = x * 4;
                    hash = (hash ^ row[offset + 2]) * 16777619;
                    hash = (hash ^ row[offset + 1]) * 16777619;
                    hash = (hash ^ row[offset]) * 16777619;
                }
            }
            frameHash = hash;
            if (!forceSend && options.Dedup && state.HasLastFrameHash && state.LastFrameHash == hash) return null;

            // Keep the helper on one core. The agent and its JPEG encoder need
            // the other core; Parallel.For on a 2C/4T host increased end-to-end
            // frame time through thread-pool contention.
            byte[] rgb = state.RgbBuffer;
            for (int y = 0; y < height; y++) ConvertRowToRgb(source, pitch, y, width, rgb);
            return rgb;
        }
    }

    private static unsafe void ConvertRowToRgb(byte* data, int pitch, int y, int width, byte[] rgb)
    {
        byte* row = data + y * pitch;
        int target = y * width * 3;
        for (int x = 0; x < width; x++)
        {
            rgb[target++] = row[2];
            rgb[target++] = row[1];
            rgb[target++] = row[0];
            row += 4;
        }
    }

    private static IntPtr CreateD3DDevice(out IntPtr context, out IntPtr graphicsDevice)
    {
        context = IntPtr.Zero;
        graphicsDevice = IntPtr.Zero;
        IntPtr device;
        int featureLevel;
        int hr = D3D11CreateDevice(IntPtr.Zero, 1, IntPtr.Zero, D3D11CreateDeviceBgraSupport, IntPtr.Zero, 0, 7, out device, out featureLevel, out context);
        if (hr != 0) throw new InvalidOperationException("D3D11CreateDevice failed 0x" + hr.ToString("x"));

        Guid iidDxgi = new Guid("54EC77FA-1377-44E6-8C32-88FD5F44C84C");
        IntPtr dxgi;
        hr = Marshal.QueryInterface(device, ref iidDxgi, out dxgi);
        if (hr != 0)
        {
            Marshal.Release(device);
            throw new InvalidOperationException("IDXGIDevice is unavailable");
        }
        try
        {
            hr = CreateDirect3D11DeviceFromDXGIDevice(dxgi, out graphicsDevice);
            if (hr != 0) throw new InvalidOperationException("CreateDirect3D11DeviceFromDXGIDevice failed 0x" + hr.ToString("x"));
        }
        finally
        {
            Marshal.Release(dxgi);
        }
        return device;
    }

    private static IntPtr Activate(string className, Guid iid)
    {
        IntPtr hstring;
        int hr = WindowsCreateString(className, className.Length, out hstring);
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        try
        {
            IntPtr factory;
            hr = RoGetActivationFactory(hstring, ref iid, out factory);
            if (hr != 0) Marshal.ThrowExceptionForHR(hr);
            return factory;
        }
        finally { WindowsDeleteString(hstring); }
    }

    private static int GetItemSize(IntPtr itemPtr, out SizeInt32 size)
    {
        IGraphicsCaptureItem item = (IGraphicsCaptureItem)Marshal.GetObjectForIUnknown(itemPtr);
        return item.get_Size(out size);
    }

    private static int CreateCaptureSession(IntPtr poolPtr, IntPtr itemPtr, out IntPtr session)
    {
        IDirect3D11CaptureFramePool pool = (IDirect3D11CaptureFramePool)Marshal.GetObjectForIUnknown(poolPtr);
        return pool.CreateCaptureSession(itemPtr, out session);
    }

    private static int TryGetNextFrame(IntPtr poolPtr, out IntPtr frame)
    {
        IDirect3D11CaptureFramePool pool = (IDirect3D11CaptureFramePool)Marshal.GetObjectForIUnknown(poolPtr);
        return pool.TryGetNextFrame(out frame);
    }

    private static void CloseFrame(IntPtr framePtr)
    {
        try
        {
            IClosable closable = (IClosable)Marshal.GetObjectForIUnknown(framePtr);
            closable.Close();
        }
        catch { }
        finally { Marshal.Release(framePtr); }
    }

    private static void CloseState(CaptureState state)
    {
        if (state.Session != IntPtr.Zero)
        {
            try { ((IClosable)Marshal.GetObjectForIUnknown(state.Session)).Close(); } catch { }
            Marshal.Release(state.Session);
        }
        if (state.Pool != IntPtr.Zero)
        {
            try { ((IClosable)Marshal.GetObjectForIUnknown(state.Pool)).Close(); } catch { }
            Marshal.Release(state.Pool);
        }
        if (state.StagingTexture != IntPtr.Zero) Marshal.Release(state.StagingTexture);
        if (state.Item != IntPtr.Zero) Marshal.Release(state.Item);
        if (state.GraphicsDevice != IntPtr.Zero) Marshal.Release(state.GraphicsDevice);
        if (state.Context != IntPtr.Zero) Marshal.Release(state.Context);
        if (state.Device != IntPtr.Zero) Marshal.Release(state.Device);
    }

    private static IntPtr ReadVtableSlot(IntPtr instance, int slot)
    {
        IntPtr vtable = Marshal.ReadIntPtr(instance);
        return Marshal.ReadIntPtr(vtable, slot * IntPtr.Size);
    }

    private static void WriteMessage(Stream stream, string header, byte[] payload)
    {
        byte[] headerBytes = Encoding.UTF8.GetBytes(header);
        int payloadLength = payload == null ? 0 : payload.Length;
        byte[] lengths = new byte[8];
        WriteUInt32(lengths, 0, (uint)headerBytes.Length);
        WriteUInt32(lengths, 4, (uint)payloadLength);
        stream.Write(lengths, 0, lengths.Length);
        stream.Write(headerBytes, 0, headerBytes.Length);
        if (payloadLength > 0) stream.Write(payload, 0, payloadLength);
        stream.Flush();
    }

    private static void WriteUInt32(byte[] buffer, int offset, uint value)
    {
        buffer[offset] = (byte)(value & 0xff);
        buffer[offset + 1] = (byte)((value >> 8) & 0xff);
        buffer[offset + 2] = (byte)((value >> 16) & 0xff);
        buffer[offset + 3] = (byte)((value >> 24) & 0xff);
    }

    private static void TryWriteError(Stream pipe, Exception error)
    {
        if (pipe == null) return;
        try
        {
            string message = error.Message ?? "capture helper failed";
            if (message.Length > 300) message = message.Substring(0, 300);
            message = message.Replace("\\", "/").Replace("\"", "'").Replace("\r", " ").Replace("\n", " ");
            WriteMessage(pipe, "{\"type\":\"error\",\"code\":\"helper_exception\",\"message\":\"" + message + "\"}", null);
        }
        catch { }
    }
}
