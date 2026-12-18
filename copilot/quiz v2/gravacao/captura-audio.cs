// Grava em WAV o som que sai no alto-falante padrão (WASAPI loopback, a mesma técnica do gravador do Windows).
// Uso: captura-audio.exe saida.wav   -> imprime "INICIO <epoch ms>" e grava até a entrada padrão ser fechada.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCom { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient
{
    int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    int GetBufferSize(out uint frames);
    int GetStreamLatency(out long latency);
    int GetCurrentPadding(out uint padding);
    int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closestMatch);
    int GetMixFormat(out IntPtr format);
    int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
    int Start();
    int Stop();
    int Reset();
    int SetEventHandle(IntPtr handle);
    int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient
{
    int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
    int ReleaseBuffer(uint frames);
    int GetNextPacketSize(out uint frames);
}

static class CapturaAudio
{
    const int AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;

    static void Verificar(int hr, string etapa)
    {
        if (hr < 0) throw new Exception(etapa + " falhou (HRESULT 0x" + hr.ToString("X8") + ")");
    }

    static long Agora100ns()
    {
        return (long)(System.Diagnostics.Stopwatch.GetTimestamp() * (10000000.0 / System.Diagnostics.Stopwatch.Frequency));
    }

    static int Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("Uso: captura-audio.exe saida.wav");
            return 2;
        }

        try
        {
            var enumerador = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            IMMDevice dispositivo;
            Verificar(enumerador.GetDefaultAudioEndpoint(0, 0, out dispositivo), "GetDefaultAudioEndpoint");

            Guid iidAudioClient = typeof(IAudioClient).GUID;
            object obj;
            Verificar(dispositivo.Activate(ref iidAudioClient, 23, IntPtr.Zero, out obj), "Activate");
            var cliente = (IAudioClient)obj;

            IntPtr formato;
            Verificar(cliente.GetMixFormat(out formato), "GetMixFormat");
            int taxa = Marshal.ReadInt32(formato, 4);
            int bytesPorQuadro = Marshal.ReadInt16(formato, 12);
            int tamanhoFormato = 18 + Marshal.ReadInt16(formato, 16);
            byte[] fmt = new byte[tamanhoFormato];
            Marshal.Copy(formato, fmt, 0, tamanhoFormato);

            Verificar(cliente.Initialize(0, AUDCLNT_STREAMFLAGS_LOOPBACK, 10000000, 0, formato, IntPtr.Zero), "Initialize");
            Guid iidCaptura = typeof(IAudioCaptureClient).GUID;
            Verificar(cliente.GetService(ref iidCaptura, out obj), "GetService");
            var captura = (IAudioCaptureClient)obj;

            bool parar = false;
            new Thread(() => { Console.In.ReadToEnd(); parar = true; }) { IsBackground = true }.Start();

            using (var arq = new BinaryWriter(File.Create(args[0])))
            {
                arq.Write(new[] { 'R', 'I', 'F', 'F' }); arq.Write(0);
                arq.Write(new[] { 'W', 'A', 'V', 'E' });
                arq.Write(new[] { 'f', 'm', 't', ' ' }); arq.Write(tamanhoFormato); arq.Write(fmt);
                arq.Write(new[] { 'd', 'a', 't', 'a' }); arq.Write(0);
                long inicioDados = arq.BaseStream.Position;

                Verificar(cliente.Start(), "Start");
                long inicio = Agora100ns();
                Console.WriteLine("INICIO " + (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds);
                Console.Out.Flush();

                // Sem som tocando, o loopback não entrega pacotes: o silêncio é preenchido pela posição de tempo de cada pacote.
                long quadrosGravados = 0;
                while (!parar)
                {
                    Thread.Sleep(10);
                    uint tamanhoPacote;
                    Verificar(captura.GetNextPacketSize(out tamanhoPacote), "GetNextPacketSize");
                    while (tamanhoPacote > 0)
                    {
                        IntPtr dados; uint quadros, flags; ulong posDispositivo, posQpc;
                        Verificar(captura.GetBuffer(out dados, out quadros, out flags, out posDispositivo, out posQpc), "GetBuffer");

                        long posicao = ((long)posQpc - inicio) * taxa / 10000000;
                        if (posicao > quadrosGravados)
                        {
                            arq.Write(new byte[(posicao - quadrosGravados) * bytesPorQuadro]);
                            quadrosGravados = posicao;
                        }

                        byte[] bloco = new byte[quadros * bytesPorQuadro];
                        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) == 0) Marshal.Copy(dados, bloco, 0, bloco.Length);
                        arq.Write(bloco);
                        quadrosGravados += quadros;

                        Verificar(captura.ReleaseBuffer(quadros), "ReleaseBuffer");
                        Verificar(captura.GetNextPacketSize(out tamanhoPacote), "GetNextPacketSize");
                    }
                }
                cliente.Stop();

                long quadrosFinais = (Agora100ns() - inicio) * taxa / 10000000;
                if (quadrosFinais > quadrosGravados)
                {
                    arq.Write(new byte[(quadrosFinais - quadrosGravados) * bytesPorQuadro]);
                }

                long tamanhoDados = arq.BaseStream.Position - inicioDados;
                arq.Seek(4, SeekOrigin.Begin); arq.Write((int)(arq.BaseStream.Length - 8));
                arq.Seek((int)inicioDados - 4, SeekOrigin.Begin); arq.Write((int)tamanhoDados);
            }
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
