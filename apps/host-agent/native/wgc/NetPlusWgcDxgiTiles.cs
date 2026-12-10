// DXGI tile-atlas extraction. A dirty/move rectangle marks 128x128 tiles;
// only those tiles are copied into one atlas, encoded once and composited by
// the browser at their original screen positions.
using System;
using System.Runtime.InteropServices;
using System.Text;

internal static partial class NetPlusWgcCapture
{
    private const int DxgiTileSize = 128;
    private const int DxgiMaxTiles = 64;

    private struct DxgiTile
    {
        public int X;
        public int Y;
        public int W;
        public int H;
        public int AX;
        public int AY;
    }

    private static bool ReadDxgiTiles(
        DxgiState state,
        int width,
        int height,
        out int dirtyCount,
        out int moveCount,
        out int tileCount)
    {
        dirtyCount = 0;
        moveCount = 0;
        tileCount = 0;
        if (state.Meta == IntPtr.Zero || state.DirtyRects == null || state.MoveRects == null) return false;

        int cols = (width + DxgiTileSize - 1) / DxgiTileSize;
        int rows = (height + DxgiTileSize - 1) / DxgiTileSize;
        if (cols < 1 || rows < 1) return false;
        if (state.TileMask == null || state.TileMask.Length != cols * rows)
        {
            state.TileMask = new bool[cols * rows];
            state.TileCols = cols;
            state.TileRows = rows;
        }
        Array.Clear(state.TileMask, 0, state.TileMask.Length);

        uint required;
        int hr = state.DirtyRects(state.Duplication, (uint)state.MetaSize, state.Meta, out required);
        if ((uint)hr == DxgiErrorMoreData)
        {
            int next = Math.Min(MaxMetaBytes, Math.Max(state.MetaSize * 2, (int)required + 4096));
            if (next <= state.MetaSize) return false;
            Marshal.FreeHGlobal(state.Meta);
            state.Meta = Marshal.AllocHGlobal(next);
            state.MetaSize = next;
            hr = state.DirtyRects(state.Duplication, (uint)state.MetaSize, state.Meta, out required);
        }
        if (hr == 0 && required > 0)
        {
            int count = Math.Min(MaxDirtyRects, (int)(required / (uint)Marshal.SizeOf(typeof(DxgiRect))));
            dirtyCount = count;
            for (int i = 0; i < count; i++)
            {
                IntPtr pointer = new IntPtr(state.Meta.ToInt64() + i * Marshal.SizeOf(typeof(DxgiRect)));
                DxgiRect rect = ClampDxgi((DxgiRect)Marshal.PtrToStructure(pointer, typeof(DxgiRect)), width, height);
                MarkDxgiTile(state, rect, ref tileCount);
            }
        }

        hr = state.MoveRects(state.Duplication, (uint)state.MetaSize, state.Meta, out required);
        if ((uint)hr == DxgiErrorMoreData)
        {
            int next = Math.Min(MaxMetaBytes, Math.Max(state.MetaSize * 2, (int)required + 4096));
            if (next <= state.MetaSize) return tileCount > 0;
            Marshal.FreeHGlobal(state.Meta);
            state.Meta = Marshal.AllocHGlobal(next);
            state.MetaSize = next;
            hr = state.MoveRects(state.Duplication, (uint)state.MetaSize, state.Meta, out required);
        }
        if (hr == 0 && required > 0)
        {
            int count = Math.Min(MaxDirtyRects, (int)(required / (uint)Marshal.SizeOf(typeof(DxgiMoveRect))));
            moveCount = count;
            for (int i = 0; i < count; i++)
            {
                IntPtr pointer = new IntPtr(state.Meta.ToInt64() + i * Marshal.SizeOf(typeof(DxgiMoveRect)));
                DxgiMoveRect move = (DxgiMoveRect)Marshal.PtrToStructure(pointer, typeof(DxgiMoveRect));
                int moveWidth = move.Destination.Right - move.Destination.Left;
                int moveHeight = move.Destination.Bottom - move.Destination.Top;
                MarkDxgiTile(state, ClampDxgi(move.Destination, width, height), ref tileCount);
                MarkDxgiTile(state, ClampDxgi(new DxgiRect
                {
                    Left = move.Source.X,
                    Top = move.Source.Y,
                    Right = move.Source.X + moveWidth,
                    Bottom = move.Source.Y + moveHeight,
                }, width, height), ref tileCount);
            }
        }
        return tileCount > 0;
    }

    private static void MarkDxgiTile(DxgiState state, DxgiRect rect, ref int tileCount)
    {
        if (rect.Right <= rect.Left || rect.Bottom <= rect.Top) return;
        int firstX = Math.Max(0, rect.Left / DxgiTileSize);
        int firstY = Math.Max(0, rect.Top / DxgiTileSize);
        int lastX = Math.Min(state.TileCols - 1, (rect.Right - 1) / DxgiTileSize);
        int lastY = Math.Min(state.TileRows - 1, (rect.Bottom - 1) / DxgiTileSize);
        for (int y = firstY; y <= lastY; y++)
        {
            for (int x = firstX; x <= lastX; x++)
            {
                int index = y * state.TileCols + x;
                if (state.TileMask[index]) continue;
                state.TileMask[index] = true;
                tileCount++;
            }
        }
    }

    private static unsafe bool CopyDxgiTiles(
        DxgiState state,
        IntPtr texture,
        int sourceWidth,
        int sourceHeight,
        int tileCount,
        out byte[] atlas,
        out int atlasWidth,
        out int atlasHeight,
        out string manifest)
    {
        atlas = null;
        atlasWidth = 0;
        atlasHeight = 0;
        manifest = "[]";
        if (tileCount < 1 || tileCount > DxgiMaxTiles) return false;
        if (state.Buffer.RgbBuffer == null) return false;

        int cols = Math.Min(8, Math.Max(1, (int)Math.Ceiling(Math.Sqrt(tileCount))));
        int rows = (tileCount + cols - 1) / cols;
        atlasWidth = cols * DxgiTileSize;
        atlasHeight = rows * DxgiTileSize;

        if (state.PartialStaging == IntPtr.Zero || state.PartialWidth != atlasWidth || state.PartialHeight != atlasHeight)
        {
            if (state.PartialStaging != IntPtr.Zero) Marshal.Release(state.PartialStaging);
            D3D11Texture2DDesc desc = new D3D11Texture2DDesc();
            desc.Width = (uint)atlasWidth;
            desc.Height = (uint)atlasHeight;
            desc.MipLevels = 1;
            desc.ArraySize = 1;
            desc.Format = PixelFormatBgra8;
            desc.SampleCount = 1;
            desc.Usage = D3D11UsageStaging;
            desc.CPUAccessFlags = D3D11CpuAccessRead;
            IntPtr staging;
            int stageHr = state.Buffer.CreateTexture2D(state.Device, ref desc, IntPtr.Zero, out staging);
            if (stageHr != 0) return false;
            state.PartialStaging = staging;
            state.PartialWidth = atlasWidth;
            state.PartialHeight = atlasHeight;
        }

        DxgiTile[] tiles = new DxgiTile[tileCount];
        int index = 0;
        for (int y = 0; y < state.TileRows && index < tileCount; y++)
        {
            for (int x = 0; x < state.TileCols && index < tileCount; x++)
            {
                if (!state.TileMask[y * state.TileCols + x]) continue;
                int screenX = x * DxgiTileSize;
                int screenY = y * DxgiTileSize;
                int tileW = Math.Min(DxgiTileSize, sourceWidth - screenX);
                int tileH = Math.Min(DxgiTileSize, sourceHeight - screenY);
                if (tileW < 1 || tileH < 1) continue;
                DxgiTile tile = new DxgiTile
                {
                    X = screenX,
                    Y = screenY,
                    W = tileW,
                    H = tileH,
                    AX = (index % cols) * DxgiTileSize,
                    AY = (index / cols) * DxgiTileSize,
                };
                tiles[index] = tile;
                index++;
                D3D11Box box = new D3D11Box
                {
                    Left = screenX,
                    Top = screenY,
                    Front = 0,
                    Right = screenX + tileW,
                    Bottom = screenY + tileH,
                    Back = 1,
                };
                state.CopySubresource(state.Context, state.PartialStaging, 0, tile.AX, tile.AY, 0, texture, 0, ref box);
            }
        }
        if (index == 0) return false;

        D3D11MappedSubresource mapped;
        int mapHr = state.Buffer.Map(state.Context, state.PartialStaging, 0, D3D11MapRead, 0, out mapped);
        if (mapHr != 0) return false;
        int atlasBundle = atlasWidth * atlasHeight * 3;
        try
        {
            if (state.CropBuffer == null || state.CropBuffer.Length != atlasBundle)
                state.CropBuffer = new byte[atlasBundle];
            Array.Clear(state.CropBuffer, 0, state.CropBuffer.Length);
            byte[] rgb = state.CropBuffer;
            byte[] full = state.Buffer.RgbBuffer;
            int fullWidth = state.Buffer.BufferWidth;
            int fullHeight = state.Buffer.BufferHeight;
            if (fullWidth < 2 || fullHeight < 2 || full.Length < fullWidth * fullHeight * 3) return false;

            for (int i = 0; i < index; i++)
            {
                DxgiTile tile = tiles[i];
                for (int y = 0; y < tile.H; y++)
                {
                    byte* row = (byte*)mapped.Data + (tile.AY + y) * (int)mapped.RowPitch + tile.AX * 4;
                    int atlasTarget = ((tile.AY + y) * atlasWidth + tile.AX) * 3;
                    int fullTarget = ((tile.Y + y) * fullWidth + tile.X) * 3;
                    for (int x = 0; x < tile.W; x++)
                    {
                        byte blue = row[0];
                        byte green = row[1];
                        byte red = row[2];
                        rgb[atlasTarget++] = red;
                        rgb[atlasTarget++] = green;
                        rgb[atlasTarget++] = blue;
                        full[fullTarget++] = red;
                        full[fullTarget++] = green;
                        full[fullTarget++] = blue;
                        row += 4;
                    }
                }
            }
        }
        finally
        {
            state.Buffer.Unmap(state.Context, state.PartialStaging, 0);
        }

        state.CropWidth = atlasWidth;
        state.CropHeight = atlasHeight;
        state.Buffer.HasLastFrameHash = false;
        StringBuilder json = new StringBuilder("[");
        for (int i = 0; i < index; i++)
        {
            DxgiTile tile = tiles[i];
            if (i > 0) json.Append(',');
            json.Append("{\"x\":").Append(tile.X)
                .Append(",\"y\":").Append(tile.Y)
                .Append(",\"w\":").Append(tile.W)
                .Append(",\"h\":").Append(tile.H)
                .Append(",\"ax\":").Append(tile.AX)
                .Append(",\"ay\":").Append(tile.AY).Append('}');
        }
        json.Append(']');
        manifest = json.ToString();
        atlas = state.CropBuffer;
        return true;
    }
}
