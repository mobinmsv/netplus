// DXGI Desktop Duplication mode for the NetPlus capture helper.
// Kept in a partial class so the WGC path and the DXGI path stay reviewable.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class NetPlusWgcCapture
{
    private static int CaptureDxgi(Options options)
    {
        DxgiState state = new DxgiState();
        Stream pipe = null;
        try
        {
            CreateDxgiDuplication(state, options);
            if (options.Verbose)
                Console.Error.WriteLine("[dxgi] duplication ready " + state.Desc.ModeDesc.Width + "x" + state.Desc.ModeDesc.Height + " format=" + state.Desc.ModeDesc.Format + " rotation=" + state.Desc.Rotation);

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
                        if (state.Buffer.RgbBuffer != null && state.SinceLastSent.ElapsedMilliseconds >= 2000)
                        {
                            sequence++;
                            string keepalive = "{\"type\":\"frame\",\"source\":\"dxgi\",\"seq\":" + sequence + ",\"width\":" + state.StagingWidth + ",\"height\":" + state.StagingHeight + ",\"format\":\"rgb\",\"stride\":" + (state.StagingWidth * 3) + ",\"full\":true,\"dirty\":0}";
                            WriteMessage(pipe, keepalive, state.Buffer.RgbBuffer);
                            state.SinceLastSent.Restart();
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
                        }

                        state.Buffer.CopyResource(state.Context, state.StagingTexture, texture);
                        D3D11MappedSubresource mapped;
                        hr = state.Buffer.Map(state.Context, state.StagingTexture, 0, D3D11MapRead, 0, out mapped);
                        if (hr != 0) continue;
                        byte[] pixels;
                        uint frameHash;
                        try
                        {
                            bool forceSend = state.SinceLastSent.ElapsedMilliseconds >= 2000;
                            pixels = CopyToRgb(state.Buffer, mapped, state.StagingWidth, state.StagingHeight, options, forceSend, out frameHash);
                        }
                        finally
                        {
                            state.Buffer.Unmap(state.Context, state.StagingTexture, 0);
                        }
                        if (pixels != null)
                        {
                            sequence++;
                            string header = "{\"type\":\"frame\",\"source\":\"dxgi\",\"seq\":" + sequence + ",\"width\":" + state.StagingWidth + ",\"height\":" + state.StagingHeight + ",\"format\":\"rgb\",\"stride\":" + (state.StagingWidth * 3) + ",\"full\":true,\"dirty\":0}";
                            WriteMessage(pipe, header, pixels);
                            state.SinceLastSent.Restart();
                            sent = true;
                            if (options.Verbose) Console.Error.WriteLine("[dxgi] frame " + sequence + " " + state.StagingWidth + "x" + state.StagingHeight);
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

        Guid iidOutput1 = new Guid("00cddea8-939b-4b83-a340-a685226666cc");
        hr = Marshal.QueryInterface(state.Output, ref iidOutput1, out state.Output1);
        if (hr != 0) throw new InvalidOperationException("QueryInterface IDXGIOutput1 failed 0x" + hr.ToString("x"));
        DxgiDuplicateOutputDelegate duplicate = (DxgiDuplicateOutputDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Output1, 22), typeof(DxgiDuplicateOutputDelegate));
        hr = duplicate(state.Output1, state.Device, out state.Duplication);
        if (hr != 0 || state.Duplication == IntPtr.Zero) throw new InvalidOperationException("DuplicateOutput failed 0x" + hr.ToString("x"));

        state.GetDesc = (DxgiGetDuplDescDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 7), typeof(DxgiGetDuplDescDelegate));
        state.Acquire = (DxgiAcquireNextFrameDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 8), typeof(DxgiAcquireNextFrameDelegate));
        state.ReleaseFrame = (DxgiReleaseFrameDelegate)Marshal.GetDelegateForFunctionPointer(ReadVtableSlot(state.Duplication, 14), typeof(DxgiReleaseFrameDelegate));
        state.GetDesc(state.Duplication, out state.Desc);
        if (state.Desc.Rotation != DxgiRotationIdentity || state.Desc.ModeDesc.Format != DxgiFormatBgra8)
            throw new InvalidOperationException("DXGI output is not identity/BGRA8");
        if (state.Desc.ModeDesc.Width < 2 || state.Desc.ModeDesc.Height < 2)
            throw new InvalidOperationException("DXGI output has no capturable size");
    }

    private static void CloseDxgiState(DxgiState state)
    {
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
