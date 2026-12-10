// DXGI Desktop Duplication mode for the NetPlus capture helper.
// Full-frame and dirty-rect partial modes; WGC remains the fallback.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class NetPlusWgcCapture
{
    private const uint DxgiErrorMoreData = 0x887A0001;
    private const int DxgiFormatBgra8Local = 87;
    private const int MaxDirtyRects = 4096;
    private const int MaxMetaBytes = 4 * 1024 * 1024;

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiRect { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct DxgiMoveRect { public DxgiPoint Source; public DxgiRect Destination; }

    [StructLayout(LayoutKind.Sequential)]
    private struct D3D11Box { public int Left; public int Top; public int Front; public int Right; public int Bottom; public int Back; }

    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiDirtyRectsDelegate(IntPtr self, uint size, IntPtr rects, out uint required);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    private delegate int DxgiMoveRectsDelegate(IntPtr self, uint size, IntPtr rects, out uint required);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)]
    // ID3D11DeviceContext::CopySubresourceRegion returns void. A delegate that
    // declares int would read garbage from EAX and falsely report failure.
    private delegate void DxgiCopySubresourceDelegate(IntPtr self, IntPtr destination, uint destSubresource, int destX, int destY, int destZ, IntPtr source, uint srcSubresource, ref D3D11Box box);

    private static int CaptureDxgi(Options options)
    {
        DxgiState state = new DxgiState();
        Stream pipe = null;
        try
        {
            state.FullIntervalMs = Math.Max(250, Math.Min(10000, options.FullIntervalMs));
            CreateDxgiDuplication(state, options);
            if (options.Partial)
            {
                state.MetaSize = 1024 * 1024;
                state.Meta = Marshal.AllocHGlobal(state.MetaSize);
            }
            if (options.Verbose)
                Console.Error.WriteLine("[dxgi] duplication ready " + state.Desc.ModeDesc.Width + "x" + state.Desc.ModeDesc.Height + " format=" + state.Desc.ModeDesc.Format + " partial=" + options.Partial);

            NamedPipeClientStream pipeClient = new NamedPipeClientStream(".", options.PipeName, PipeDirection.Out, PipeOptions.None);
            try { pipeClient.Connect(PipeConnectTimeoutMs); }
            catch (Exception)
            {
                Console.Error.WriteLine("capture pipe connection timed out");
                return 5;
            }
            pipe = pipeClient;
            WriteMessage(pipe, "{\"type\":\"ready\",\"source\":\"dxgi\",\"version\":\"" + HelperVersion + "\",\"width\":" + state.Desc.ModeDesc.Width + ",\"height\":" + state.Desc.ModeDesc.Height + ",\"format\":\"rgb\",\"pid\":0,\"hwnd\":\"0x0\",\"monitor\":\"0x" + options.Monitor.ToInt64().ToString("x") + "\",\"cursorEmbedded\":false}", null);

            long sequence = 0;
            int frameBudgetMs = Math.Max(1, 1000 / Math.Max(1, options.Fps));
            int timeoutMs = Math.Max(1, frameBudgetMs);
            while (true)
            {
                DxgiOutduplFrameInfo info;
                IntPtr resource;
                int hr = state.Acquire(state.Duplication, (uint)timeoutMs, out info, out resource);
                if (hr != 0)
                {
                    if ((uint)hr == DxgiErrorWaitTimeout)
                    {
                        if (state.Buffer.RgbBuffer != null && state.SinceLastSent.ElapsedMilliseconds >= state.FullIntervalMs)
                        {
                            SendDxgiFull(state, pipe, ref sequence);
                        }
                        continue;
                    }
                    string code = (uint)hr == DxgiErrorAccessLost
                        ? "dxgi_access_lost"
                        : ((uint)hr == DxgiErrorAccessDenied ? "dxgi_access_denied" : "dxgi_acquire_failed");
                    WriteMessage(pipe, "{\"type\":\"error\",\"code\":\"" + code + "\",\"hr\":\"0x" + hr.ToString("x") + "\"}", null);
                    return 9;
                }

                bool sent = false;
                try
                {
                    if (resource == IntPtr.Zero) continue;
                    Guid iidTexture = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
                    IntPtr texture;
                    hr = Marshal.QueryInterface(resource, ref iidTexture, out texture);
                    if (hr != 0) continue;
                    try
                    {
                        D3D11Texture2DDesc desc;
                        GetDescDelegate getDesc = (GetDescDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(texture, 10), typeof(GetDescDelegate));
                        getDesc(texture, out desc);
                        if (desc.Width < 2 || desc.Height < 2) continue;

                        if (options.Partial)
                        {
                            int dirtyCount;
                            int moveCount;
                            int tileCount;
                            if (!ReadDxgiTiles(state, (int)desc.Width, (int)desc.Height, out dirtyCount, out moveCount, out tileCount))
                            {
                                if (options.Verbose) Console.Error.WriteLine("[dxgi] no dirty/move metadata");
                                continue;
                            }
                            int tileArea = tileCount * DxgiTileSize * DxgiTileSize;
                            bool forceFull =
                                state.Buffer.RgbBuffer == null ||
                                tileCount < 1 ||
                                tileCount > DxgiMaxTiles ||
                                tileArea >= (int)(desc.Width * desc.Height * 6 / 10) ||
                                state.SinceLastFull.ElapsedMilliseconds >= state.FullIntervalMs;
                            if (options.Verbose) Console.Error.WriteLine("[dxgi] tiles=" + tileCount + " dirty=" + dirtyCount + " move=" + moveCount + " forceFull=" + forceFull);
                            if (!forceFull)
                            {
                                byte[] atlas;
                                int atlasWidth;
                                int atlasHeight;
                                string manifest;
                                if (CopyDxgiTiles(state, texture, (int)desc.Width, (int)desc.Height, tileCount, out atlas, out atlasWidth, out atlasHeight, out manifest))
                                {
                                    sequence++;
                                    string header = "{\"type\":\"frame\",\"source\":\"dxgi\",\"seq\":" + sequence + ",\"width\":" + atlasWidth + ",\"height\":" + atlasHeight + ",\"format\":\"rgb\",\"stride\":" + (atlasWidth * 3) + ",\"full\":false,\"partial\":true,\"atlas\":true,\"fullWidth\":" + state.Buffer.BufferWidth + ",\"fullHeight\":" + state.Buffer.BufferHeight + ",\"tiles\":" + manifest + ",\"dirty\":" + dirtyCount + ",\"move\":" + moveCount + "}";
                                    WriteMessage(pipe, header, atlas);
                                    state.SinceLastSent.Restart();
                                    sent = true;
                                    if (options.Verbose) Console.Error.WriteLine("[dxgi] tile atlas " + sequence + " " + atlasWidth + "x" + atlasHeight + " tiles=" + tileCount);
                                }
                            }
                        }
                        if (!sent)
                        {
                            if (state.StagingTexture == IntPtr.Zero || state.StagingWidth != (int)desc.Width || state.StagingHeight != (int)desc.Height)
                            {
                                if (state.StagingTexture != IntPtr.Zero) Marshal.Release(state.StagingTexture);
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
                                hr = state.Buffer.CreateTexture2D(state.Device, ref stagingDesc, IntPtr.Zero, out staging);
                                if (hr != 0) continue;
                                state.StagingTexture = staging;
                                state.StagingWidth = (int)desc.Width;
                                state.StagingHeight = (int)desc.Height;
                                state.Buffer.HasLastFrameHash = false;
                            }

                            state.Buffer.CopyResource(state.Context, state.StagingTexture, texture);
                            D3D11MappedSubresource mapped;
                            hr = state.Buffer.Map(state.Context, state.StagingTexture, 0, D3D11MapRead, 0, out mapped);
                            if (hr != 0) continue;
                            byte[] pixels;
                            uint frameHash;
                            try
                            {
                                bool forceSend = state.Buffer.RgbBuffer == null || state.SinceLastFull.ElapsedMilliseconds >= state.FullIntervalMs;
                                pixels = CopyToRgb(state.Buffer, mapped, state.StagingWidth, state.StagingHeight, options, forceSend, out frameHash);
                            }
                            finally
                            {
                                state.Buffer.Unmap(state.Context, state.StagingTexture, 0);
                            }
                            if (pixels != null)
                            {
                                sequence++;
                                string header = "{\"type\":\"frame\",\"source\":\"dxgi\",\"seq\":" + sequence + ",\"width\":" + state.StagingWidth + ",\"height\":" + state.StagingHeight + ",\"format\":\"rgb\",\"stride\":" + (state.StagingWidth * 3) + ",\"full\":true,\"partial\":false,\"x\":0,\"y\":0,\"fullWidth\":" + state.StagingWidth + ",\"fullHeight\":" + state.StagingHeight + ",\"dirty\":0,\"move\":0}";
                                WriteMessage(pipe, header, pixels);
                                state.Buffer.LastFrameHash = frameHash;
                                state.Buffer.HasLastFrameHash = true;
                                state.SinceLastSent.Restart();
                                state.SinceLastFull.Restart();
                                sent = true;
                                if (options.Verbose) Console.Error.WriteLine("[dxgi] full " + sequence + " " + state.StagingWidth + "x" + state.StagingHeight);
                            }
                        }
                    }
                    finally
                    {
                        Marshal.Release(texture);
                    }
                }
                finally
                {
                    if (resource != IntPtr.Zero) Marshal.Release(resource);
                    state.ReleaseFrame(state.Duplication);
                }

                if (sent)
                {
                    int elapsed = (int)state.SinceLastSent.ElapsedMilliseconds;
                    if (elapsed < frameBudgetMs) Thread.Sleep(frameBudgetMs - elapsed);
                }
            }
        }
        finally
        {
            CloseDxgiState(state);
            if (pipe != null) { try { pipe.Dispose(); } catch { } }
        }
    }

    private static void SendDxgiFull(DxgiState state, Stream pipe, ref long sequence)
    {
        if (state.Buffer.RgbBuffer == null || state.Buffer.BufferWidth < 2 || state.Buffer.BufferHeight < 2) return;
        sequence++;
        string header = "{\"type\":\"frame\",\"source\":\"dxgi\",\"seq\":" + sequence + ",\"width\":" + state.Buffer.BufferWidth + ",\"height\":" + state.Buffer.BufferHeight + ",\"format\":\"rgb\",\"stride\":" + (state.Buffer.BufferWidth * 3) + ",\"full\":true,\"partial\":false,\"x\":0,\"y\":0,\"fullWidth\":" + state.Buffer.BufferWidth + ",\"fullHeight\":" + state.Buffer.BufferHeight + ",\"dirty\":0,\"move\":0}";
        WriteMessage(pipe, header, state.Buffer.RgbBuffer);
        state.SinceLastSent.Restart();
        state.SinceLastFull.Restart();
    }

    private static DxgiRect ClampDxgi(DxgiRect rect, int width, int height)
    {
        DxgiRect result = rect;
        result.Left = Math.Max(0, Math.Min(width, result.Left));
        result.Top = Math.Max(0, Math.Min(height, result.Top));
        result.Right = Math.Max(result.Left, Math.Min(width, result.Right));
        result.Bottom = Math.Max(result.Top, Math.Min(height, result.Bottom));
        return result;
    }

    private static void CreateDxgiDuplication(DxgiState state, Options options)
    {
        Guid iidFactory = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
        int hr = CreateDXGIFactory1(ref iidFactory, out state.Factory);
        if (hr != 0) throw new InvalidOperationException("CreateDXGIFactory1 failed 0x" + hr.ToString("x"));

        DxgiEnumAdapters1Delegate enumAdapters = (DxgiEnumAdapters1Delegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Factory, 12), typeof(DxgiEnumAdapters1Delegate));
        bool found = false;
        for (uint adapterIndex = 0; adapterIndex < 8 && !found; adapterIndex++)
        {
            IntPtr adapter;
            hr = enumAdapters(state.Factory, adapterIndex, out adapter);
            if (hr != 0) break;
            DxgiEnumOutputsDelegate enumOutputs = (DxgiEnumOutputsDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(adapter, 7), typeof(DxgiEnumOutputsDelegate));
            for (uint outputIndex = 0; outputIndex < 8; outputIndex++)
            {
                IntPtr output;
                hr = enumOutputs(adapter, outputIndex, out output);
                if (hr != 0) break;
                DxgiGetOutputDescDelegate getOutputDesc = (DxgiGetOutputDescDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(output, 7), typeof(DxgiGetOutputDescDelegate));
                DxgiOutputDesc desc;
                hr = getOutputDesc(output, out desc);
                if (hr == 0 && desc.Monitor == options.Monitor && desc.AttachedToDesktop != 0)
                {
                    state.Adapter = adapter;
                    state.Output = output;
                    found = true;
                    break;
                }
                Marshal.Release(output);
            }
            if (!found) Marshal.Release(adapter);
        }
        if (!found) throw new InvalidOperationException("DXGI output for the requested monitor was not found");

        int featureLevel;
        hr = D3D11CreateDevice(state.Adapter, 0, IntPtr.Zero, D3D11CreateDeviceBgraSupport, IntPtr.Zero, 0, 7, out state.Device, out featureLevel, out state.Context);
        if (hr != 0) throw new InvalidOperationException("D3D11CreateDevice(adapter) failed 0x" + hr.ToString("x"));
        state.Buffer.Device = state.Device;
        state.Buffer.Context = state.Context;
        state.Buffer.CreateTexture2D = (CreateTexture2DDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Device, 5), typeof(CreateTexture2DDelegate));
        state.Buffer.CopyResource = (CopyResourceDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 47), typeof(CopyResourceDelegate));
        state.Buffer.Map = (MapDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 14), typeof(MapDelegate));
        state.Buffer.Unmap = (UnmapDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 15), typeof(UnmapDelegate));
        state.CopySubresource = (DxgiCopySubresourceDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Context, 46), typeof(DxgiCopySubresourceDelegate));

        Guid iidOutput1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
        hr = Marshal.QueryInterface(state.Output, ref iidOutput1, out state.Output1);
        if (hr != 0) throw new InvalidOperationException("QueryInterface IDXGIOutput1 failed 0x" + hr.ToString("x"));
        DxgiDuplicateOutputDelegate duplicate = (DxgiDuplicateOutputDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Output1, 22), typeof(DxgiDuplicateOutputDelegate));
        hr = duplicate(state.Output1, state.Device, out state.Duplication);
        if (hr != 0 || state.Duplication == IntPtr.Zero) throw new InvalidOperationException("DuplicateOutput failed 0x" + hr.ToString("x"));

        state.GetDesc = (DxgiGetDuplDescDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 7), typeof(DxgiGetDuplDescDelegate));
        state.Acquire = (DxgiAcquireNextFrameDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 8), typeof(DxgiAcquireNextFrameDelegate));
        state.ReleaseFrame = (DxgiReleaseFrameDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 14), typeof(DxgiReleaseFrameDelegate));
        if (options.Partial)
        {
            state.DirtyRects = (DxgiDirtyRectsDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 9), typeof(DxgiDirtyRectsDelegate));
            state.MoveRects = (DxgiMoveRectsDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 10), typeof(DxgiMoveRectsDelegate));
        }
        state.GetDesc(state.Duplication, out state.Desc);
        if (state.Desc.Rotation != DxgiRotationIdentity || state.Desc.ModeDesc.Format != DxgiFormatBgra8Local)
            throw new InvalidOperationException("DXGI output is not identity/BGRA8");
        if (state.Desc.ModeDesc.Width < 2 || state.Desc.ModeDesc.Height < 2)
            throw new InvalidOperationException("DXGI output has no capturable size");
    }

    private static void CloseDxgiState(DxgiState state)
    {
        if (state.PartialStaging != IntPtr.Zero) Marshal.Release(state.PartialStaging);
        if (state.Meta != IntPtr.Zero) Marshal.FreeHGlobal(state.Meta);
        if (state.StagingTexture != IntPtr.Zero) Marshal.Release(state.StagingTexture);
        if (state.Duplication != IntPtr.Zero) Marshal.Release(state.Duplication);
        if (state.Output1 != IntPtr.Zero) Marshal.Release(state.Output1);
        if (state.Output != IntPtr.Zero) Marshal.Release(state.Output);
        if (state.Adapter != IntPtr.Zero) Marshal.Release(state.Adapter);
        if (state.Factory != IntPtr.Zero) Marshal.Release(state.Factory);
        if (state.Context != IntPtr.Zero) Marshal.Release(state.Context);
        if (state.Device != IntPtr.Zero) Marshal.Release(state.Device);
    }
}
