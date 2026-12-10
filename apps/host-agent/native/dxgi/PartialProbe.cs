// DXGI dirty/move-rect extraction feasibility probe.
// Compares full-frame readback+conversion with a union-box readback that maps
// only the changed pixels. This is a lab tool; it is not shipped.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class PartialProbe
{
    private const int D3D11CreateDeviceBgraSupport = 0x20;
    private const int D3D11UsageStaging = 3;
    private const uint D3D11CpuAccessRead = 0x10000;
    private const int D3D11MapRead = 2;
    private const int DxgiFormatBgra8 = 87;
    private const uint WaitTimeout = 0x887A0027;
    private const uint MoreData = 0x887A0001;
    private const int MaxMeta = 4 * 1024 * 1024;

    [StructLayout(LayoutKind.Sequential)]
    private struct Rational { public uint Numerator; public uint Denominator; }
    [StructLayout(LayoutKind.Sequential)]
    private struct ModeDesc
    {
        public uint Width; public uint Height; public Rational RefreshRate;
        public int Format; public int ScanlineOrdering; public int Scaling;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct OutputDesc
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public int Left; public int Top; public int Right; public int Bottom;
        public int Attached; public int Rotation; public IntPtr Monitor;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct DuplDesc { public ModeDesc ModeDesc; public int Rotation; public int SystemMemory; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct PointerPos { public Point Position; public int Visible; }
    [StructLayout(LayoutKind.Sequential)]
    private struct FrameInfo
    {
        public long LastPresent; public long LastMouse; public uint Accumulated;
        public int Coalesced; public int Protected; public PointerPos Pointer;
        public uint MetaSize; public uint PointerShapeSize;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MoveRect { public Point Source; public Rect Destination; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Box { public int Left; public int Top; public int Front; public int Right; public int Bottom; public int Back; }
    [StructLayout(LayoutKind.Sequential)]
    private struct TextureDesc
    {
        public uint Width; public uint Height; public uint MipLevels; public uint ArraySize;
        public int Format; public uint SampleCount; public uint SampleQuality;
        public int Usage; public uint BindFlags; public uint CpuAccess; public uint Misc;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Mapped { public IntPtr Data; public uint RowPitch; public uint DepthPitch; }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int EnumAdapters1Delegate(IntPtr self, uint index, out IntPtr adapter);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int EnumOutputsDelegate(IntPtr self, uint index, out IntPtr output);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int GetOutputDescDelegate(IntPtr self, out OutputDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int DuplicateOutputDelegate(IntPtr self, IntPtr device, out IntPtr duplication);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate void GetDuplDescDelegate(IntPtr self, out DuplDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int AcquireDelegate(IntPtr self, uint timeout, out FrameInfo info, out IntPtr resource);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int DirtyDelegate(IntPtr self, uint size, IntPtr rects, out uint required);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int MoveDelegate(IntPtr self, uint size, IntPtr rects, out uint required);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int ReleaseDelegate(IntPtr self);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int CreateTextureDelegate(IntPtr self, ref TextureDesc desc, IntPtr initial, out IntPtr texture);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate void GetTextureDescDelegate(IntPtr self, out TextureDesc desc);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate void CopyResourceDelegate(IntPtr self, IntPtr destination, IntPtr source);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int CopySubresourceDelegate(IntPtr self, IntPtr destination, uint destSubresource, int destX, int destY, int destZ, IntPtr source, uint srcSubresource, ref Box box);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int MapDelegate(IntPtr self, IntPtr resource, uint subresource, int type, uint flags, out Mapped mapped);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate void UnmapDelegate(IntPtr self, IntPtr resource, uint subresource);

    [DllImport("dxgi.dll")] private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr factory);
    [DllImport("d3d11.dll")] private static extern int D3D11CreateDevice(IntPtr adapter, int driverType, IntPtr software, uint flags, IntPtr featureLevels, uint count, uint sdk, out IntPtr device, out int level, out IntPtr context);

    private static IntPtr Slot(IntPtr instance, int slot)
    {
        IntPtr vtable = Marshal.ReadIntPtr(instance);
        return Marshal.ReadIntPtr(vtable, slot * IntPtr.Size);
    }
    private static T Del<T>(IntPtr instance, int slot) { return (T)(object)Marshal.GetDelegateForFunctionPointer(Slot(instance, slot), typeof(T)); }

    private struct State
    {
        public IntPtr Factory, Adapter, Output, Output1, Device, Context, Duplication;
        public IntPtr FullStaging, PartialStaging, Meta;
        public int FullStagingW, FullStagingH, PartialW, PartialH;
        public IntPtr Texture;
        public CreateTextureDelegate CreateTexture;
        public GetTextureDescDelegate GetTextureDesc;
        public CopyResourceDelegate CopyResource;
        public CopySubresourceDelegate CopySubresource;
        public MapDelegate Map;
        public UnmapDelegate Unmap;
        public DirtyDelegate Dirty;
        public MoveDelegate Move;
        public AcquireDelegate Acquire;
        public ReleaseDelegate Release;
        public int Width, Height;
        public int MetaSize;
    }

    private static int Main()
    {
        State s = new State();
        try
        {
            Setup(ref s);
            Console.WriteLine("output " + s.Width + "x" + s.Height);
            Run(ref s, 40);
            return 0;
        }
        catch (Exception error)
        {
            Console.WriteLine("partial probe failed: " + error.Message);
            return 1;
        }
        finally
        {
            if (s.PartialStaging != IntPtr.Zero) Marshal.Release(s.PartialStaging);
            if (s.FullStaging != IntPtr.Zero) Marshal.Release(s.FullStaging);
            if (s.Meta != IntPtr.Zero) Marshal.FreeHGlobal(s.Meta);
            if (s.Duplication != IntPtr.Zero) Marshal.Release(s.Duplication);
            if (s.Output1 != IntPtr.Zero) Marshal.Release(s.Output1);
            if (s.Output != IntPtr.Zero) Marshal.Release(s.Output);
            if (s.Adapter != IntPtr.Zero) Marshal.Release(s.Adapter);
            if (s.Factory != IntPtr.Zero) Marshal.Release(s.Factory);
            if (s.Context != IntPtr.Zero) Marshal.Release(s.Context);
            if (s.Device != IntPtr.Zero) Marshal.Release(s.Device);
        }
    }

    private static void Setup(ref State s)
    {
        Guid factoryIid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        int hr = CreateDXGIFactory1(ref factoryIid, out s.Factory);
        if (hr != 0) throw new Exception("factory 0x" + hr.ToString("x"));
        EnumAdapters1Delegate enumAdapters = Del<EnumAdapters1Delegate>(s.Factory, 12);
        if (enumAdapters(s.Factory, 0, out s.Adapter) != 0) throw new Exception("adapter");
        EnumOutputsDelegate enumOutputs = Del<EnumOutputsDelegate>(s.Adapter, 7);
        if (enumOutputs(s.Adapter, 0, out s.Output) != 0) throw new Exception("output");
        GetOutputDescDelegate getOutput = Del<GetOutputDescDelegate>(s.Output, 7);
        OutputDesc outputDesc;
        getOutput(s.Output, out outputDesc);
        int level;
        hr = D3D11CreateDevice(s.Adapter, 0, IntPtr.Zero, D3D11CreateDeviceBgraSupport, IntPtr.Zero, 0, 7, out s.Device, out level, out s.Context);
        if (hr != 0) throw new Exception("device 0x" + hr.ToString("x"));
        Guid output1Iid = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
        if (Marshal.QueryInterface(s.Output, ref output1Iid, out s.Output1) != 0) throw new Exception("output1");
        DuplicateOutputDelegate duplicate = Del<DuplicateOutputDelegate>(s.Output1, 22);
        if (duplicate(s.Output1, s.Device, out s.Duplication) != 0) throw new Exception("duplicate");
        GetDuplDescDelegate getDesc = Del<GetDuplDescDelegate>(s.Duplication, 7);
        DuplDesc desc;
        getDesc(s.Duplication, out desc);
        if (desc.Rotation != 1 || desc.ModeDesc.Format != DxgiFormatBgra8) throw new Exception("unsupported output");
        s.Width = (int)desc.ModeDesc.Width;
        s.Height = (int)desc.ModeDesc.Height;
        s.Acquire = Del<AcquireDelegate>(s.Duplication, 8);
        s.Dirty = Del<DirtyDelegate>(s.Duplication, 9);
        s.Move = Del<MoveDelegate>(s.Duplication, 10);
        s.Release = Del<ReleaseDelegate>(s.Duplication, 14);
        s.CreateTexture = Del<CreateTextureDelegate>(s.Device, 5);
        s.CopyResource = Del<CopyResourceDelegate>(s.Context, 47);
        s.CopySubresource = Del<CopySubresourceDelegate>(s.Context, 46);
        s.Map = Del<MapDelegate>(s.Context, 14);
        s.Unmap = Del<UnmapDelegate>(s.Context, 15);
        s.MetaSize = 1024 * 1024;
        s.Meta = Marshal.AllocHGlobal(s.MetaSize);
    }

    private static void CreateStaging(ref State s, bool full, int width, int height, out IntPtr texture)
    {
        TextureDesc desc = new TextureDesc();
        desc.Width = (uint)width;
        desc.Height = (uint)height;
        desc.MipLevels = 1;
        desc.ArraySize = 1;
        desc.Format = DxgiFormatBgra8;
        desc.SampleCount = 1;
        desc.Usage = D3D11UsageStaging;
        desc.CpuAccess = D3D11CpuAccessRead;
        int hr = s.CreateTexture(s.Device, ref desc, IntPtr.Zero, out texture);
        if (hr != 0) throw new Exception("staging 0x" + hr.ToString("x"));
    }

    private static Rect Union(Rect a, Rect b)
    {
        return new Rect
        {
            Left = Math.Min(a.Left, b.Left), Top = Math.Min(a.Top, b.Top),
            Right = Math.Max(a.Right, b.Right), Bottom = Math.Max(a.Bottom, b.Bottom),
        };
    }

    private static Rect Clamp(Rect r, int width, int height)
    {
        r.Left = Math.Max(0, Math.Min(width, r.Left));
        r.Top = Math.Max(0, Math.Min(height, r.Top));
        r.Right = Math.Max(r.Left, Math.Min(width, r.Right));
        r.Bottom = Math.Max(r.Top, Math.Min(height, r.Bottom));
        return r;
    }

    private static void ReadMeta(State s, FrameInfo info, out Rect[] dirty, out Rect[] moves)
    {
        dirty = new Rect[0];
        moves = new Rect[0];
        uint required;
        int hr = s.Dirty(s.Duplication, (uint)s.MetaSize, s.Meta, out required);
        if ((uint)hr == MoreData)
        {
            s.MetaSize = Math.Max(s.MetaSize * 2, (int)required + 4096);
            Marshal.FreeHGlobal(s.Meta);
            s.Meta = Marshal.AllocHGlobal(s.MetaSize);
            hr = s.Dirty(s.Duplication, (uint)s.MetaSize, s.Meta, out required);
        }
        if (hr == 0 && required > 0)
        {
            int count = (int)(required / (uint)Marshal.SizeOf(typeof(Rect)));
            dirty = new Rect[count];
            for (int i = 0; i < count; i++)
            {
                IntPtr p = new IntPtr(s.Meta.ToInt64() + i * Marshal.SizeOf(typeof(Rect)));
                dirty[i] = (Rect)Marshal.PtrToStructure(p, typeof(Rect));
            }
        }

        hr = s.Move(s.Duplication, (uint)s.MetaSize, s.Meta, out required);
        if ((uint)hr == MoreData)
        {
            s.MetaSize = Math.Max(s.MetaSize * 2, (int)required + 4096);
            Marshal.FreeHGlobal(s.Meta);
            s.Meta = Marshal.AllocHGlobal(s.MetaSize);
            hr = s.Move(s.Duplication, (uint)s.MetaSize, s.Meta, out required);
        }
        if (hr == 0 && required > 0)
        {
            int count = (int)(required / (uint)Marshal.SizeOf(typeof(MoveRect)));
            moves = new Rect[count * 2];
            for (int i = 0; i < count; i++)
            {
                IntPtr p = new IntPtr(s.Meta.ToInt64() + i * Marshal.SizeOf(typeof(MoveRect)));
                MoveRect move = (MoveRect)Marshal.PtrToStructure(p, typeof(MoveRect));
                int w = move.Destination.Right - move.Destination.Left;
                int h = move.Destination.Bottom - move.Destination.Top;
                moves[i * 2] = new Rect
                {
                    Left = move.Destination.Left, Top = move.Destination.Top,
                    Right = move.Destination.Right, Bottom = move.Destination.Bottom,
                };
                moves[i * 2 + 1] = new Rect
                {
                    Left = move.Source.X, Top = move.Source.Y,
                    Right = move.Source.X + w, Bottom = move.Source.Y + h,
                };
            }
        }
    }

    private static void Run(ref State s, int frames)
    {
        byte[] fullRgb = new byte[s.Width * s.Height * 3];
        double fullTotal = 0, partialTotal = 0;
        int fullFrames = 0, partialFrames = 0, dirtyTotal = 0, moveTotal = 0;
        Stopwatch clock = new Stopwatch();
        for (int n = 0; n < frames; n++)
        {
            FrameInfo info;
            IntPtr resource;
            int hr = s.Acquire(s.Duplication, 500, out info, out resource);
            if ((uint)hr == WaitTimeout) { n--; continue; }
            if (hr != 0) throw new Exception("acquire 0x" + hr.ToString("x"));
            try
            {
                if (resource == IntPtr.Zero) continue;
                Guid texIid = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                IntPtr texture;
                if (Marshal.QueryInterface(resource, ref texIid, out texture) != 0) continue;
                try
                {
                    Rect[] dirty, moves;
                    ReadMeta(s, info, out dirty, out moves);
                    dirtyTotal += dirty.Length;
                    moveTotal += moves.Length;

                    Rect union = new Rect { Left = int.MaxValue, Top = int.MaxValue, Right = 0, Bottom = 0 };
                    bool any = false;
                    foreach (Rect r in dirty)
                    {
                        Rect c = Clamp(r, s.Width, s.Height);
                        if (c.Right <= c.Left || c.Bottom <= c.Top) continue;
                        union = any ? Union(union, c) : c;
                        any = true;
                    }
                    foreach (Rect r in moves)
                    {
                        Rect c = Clamp(r, s.Width, s.Height);
                        if (c.Right <= c.Left || c.Bottom <= c.Top) continue;
                        union = any ? Union(union, c) : c;
                        any = true;
                    }
                    if (!any) { continue; }
                    int unionArea = (union.Right - union.Left) * (union.Bottom - union.Top);
                    if (unionArea <= 0) continue;

                    // Full-frame baseline: full GPU copy + full CPU conversion.
                    if (s.FullStaging == IntPtr.Zero) { CreateStaging(ref s, true, s.Width, s.Height, out s.FullStaging); s.FullStagingW = s.Width; s.FullStagingH = s.Height; }
                    clock.Reset(); clock.Start();
                    s.CopyResource(s.Context, s.FullStaging, texture);
                    Mapped fullMap;
                    if (s.Map(s.Context, s.FullStaging, 0, D3D11MapRead, 0, out fullMap) == 0)
                    {
                        int offset = 0;
                        unsafe
                        {
                            byte* src = (byte*)fullMap.Data;
                            for (int y = 0; y < s.Height; y++)
                            {
                                byte* row = src + y * (int)fullMap.RowPitch;
                                for (int x = 0; x < s.Width; x++)
                                {
                                    fullRgb[offset++] = row[2];
                                    fullRgb[offset++] = row[1];
                                    fullRgb[offset++] = row[0];
                                    row += 4;
                                }
                            }
                        }
                        s.Unmap(s.Context, s.FullStaging, 0);
                    }
                    clock.Stop();
                    fullTotal += clock.Elapsed.TotalMilliseconds;
                    fullFrames++;

                    // Partial: union-only GPU copy, union-only conversion. The
                    // destination is the same full RGB buffer at the union offset.
                    if (unionArea < (s.Width * s.Height * 6) / 10)
                    {
                        int uw = union.Right - union.Left;
                        int uh = union.Bottom - union.Top;
                        if (s.PartialStaging == IntPtr.Zero || s.PartialW != uw || s.PartialH != uh)
                        {
                            if (s.PartialStaging != IntPtr.Zero) Marshal.Release(s.PartialStaging);
                            CreateStaging(ref s, false, uw, uh, out s.PartialStaging);
                            s.PartialW = uw;
                            s.PartialH = uh;
                        }
                        Box box = new Box { Left = union.Left, Top = union.Top, Front = 0, Right = union.Right, Bottom = union.Bottom, Back = 1 };
                        clock.Reset(); clock.Start();
                        s.CopySubresource(s.Context, s.PartialStaging, 0, 0, 0, 0, texture, 0, ref box);
                        Mapped partMap;
                        if (s.Map(s.Context, s.PartialStaging, 0, D3D11MapRead, 0, out partMap) == 0)
                        {
                            unsafe
                            {
                                byte* src = (byte*)partMap.Data;
                                for (int y = 0; y < uh; y++)
                                {
                                    byte* row = src + y * (int)partMap.RowPitch;
                                    int target = ((union.Top + y) * s.Width + union.Left) * 3;
                                    for (int x = 0; x < uw; x++)
                                    {
                                        fullRgb[target++] = row[2];
                                        fullRgb[target++] = row[1];
                                        fullRgb[target++] = row[0];
                                        row += 4;
                                    }
                                }
                            }
                            s.Unmap(s.Context, s.PartialStaging, 0);
                        }
                        clock.Stop();
                        partialTotal += clock.Elapsed.TotalMilliseconds;
                        partialFrames++;
                        Console.WriteLine("frame " + n + " dirty=" + dirty.Length + " moves=" + moves.Length + " union=" + uw + "x" + uh + " fullMs=" + fullTotal.ToString("F1") + " partialMs=" + partialTotal.ToString("F1"));
                    }
                }
                finally { Marshal.Release(texture); }
            }
            finally
            {
                if (resource != IntPtr.Zero) Marshal.Release(resource);
                s.Release(s.Duplication);
            }
        }
        Console.WriteLine(NewtonsoftFreeJson(fullFrames, fullTotal, partialFrames, partialTotal, dirtyTotal, moveTotal));
    }

    private static string NewtonsoftFreeJson(int fullFrames, double fullTotal, int partialFrames, double partialTotal, int dirty, int moves)
    {
        double fullAvg = fullFrames > 0 ? fullTotal / fullFrames : 0;
        double partAvg = partialFrames > 0 ? partialTotal / partialFrames : 0;
        return "{\"fullFrames\":" + fullFrames + ",\"partialFrames\":" + partialFrames + ",\"dirtyRects\":" + dirty + ",\"moveRects\":" + moves + ",\"fullAvgMs\":" + fullAvg.ToString("F2") + ",\"partialAvgMs\":" + partAvg.ToString("F2") + ",\"speedup\":" + (partAvg > 0 ? (fullAvg / partAvg).ToString("F2") : "null") + "}";
    }
}
