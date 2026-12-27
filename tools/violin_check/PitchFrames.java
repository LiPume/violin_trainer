import java.io.*;
import java.nio.*;
import java.util.Locale;
import be.tarsos.dsp.pitch.*;

/** Stream mono f32le through two TarsosDSP detectors with a 10 ms hop. */
public final class PitchFrames {
    public static void main(String[] args) throws IOException {
        final int rate = Integer.parseInt(args[0]), step = rate / 100;
        final int size = Integer.parseInt(args[1]);
        PitchDetector yin = new Yin(rate, size);
        PitchDetector mpm = new McLeodPitchMethod(rate, size);
        float[] samples = new float[size];
        byte[] buffer = new byte[size * Float.BYTES];
        int hop = step * Float.BYTES;
        FloatBuffer stream = ByteBuffer.wrap(buffer).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        BufferedInputStream in = new BufferedInputStream(System.in);
        PrintWriter out = new PrintWriter(new BufferedWriter(new OutputStreamWriter(System.out)));
        out.println("time,rms,yin,yin_strength,mpm,mpm_strength");
        int overlap = 0;
        for (long start = 0; ; start += step) {
            int needed = buffer.length - overlap;
            if (in.readNBytes(buffer, overlap, needed) != needed) break;
            stream.rewind();
            stream.get(samples);
            double power = 0;
            for (float v : samples) power += v * v;
            PitchDetectionResult a = yin.getPitch(samples);
            PitchDetectionResult b = mpm.getPitch(samples);
            out.printf(Locale.ROOT, "%.6f,%.8f,%.6f,%.5f,%.6f,%.5f%n",
                    (start + size / 2.0) / rate, Math.sqrt(power / size),
                    a.getPitch(), a.getProbability(), b.getPitch(), b.getProbability());
            overlap = buffer.length - hop;
            System.arraycopy(buffer, hop, buffer, 0, overlap);
        }
        out.flush();
    }
}
