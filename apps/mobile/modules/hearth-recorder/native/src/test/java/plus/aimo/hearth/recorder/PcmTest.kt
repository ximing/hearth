package plus.aimo.hearth.recorder

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID

class PcmTest {
  @get:Rule val folder = TemporaryFolder()
  private val id = UUID.randomUUID()
  private val rate = 16000
  private val twoSeconds = ByteArray(rate * 4) { (it * 17 + 37).toByte() }
  private fun writer(dir: File, hz: Int = rate) = PcmWriter(dir, id, hz) {}
  private fun seed(dir: File) {
    writer(dir).use { w -> repeat(3) { w.append(twoSeconds, twoSeconds.size) } }
  }
  private fun corrupt(dir: File, index: Long) {
    RandomAccessFile(File(dir, "000000.pcm"), "rw").use {
      it.seek(index)
      val previous = it.read()
      it.seek(index)
      it.write(previous xor 0xff)
    }
  }

  @Test fun syncAtTwoSecondsPauseAndRotateAtExactlyOneMinute() {
    for (hz in listOf(rate, 48000)) {
      val dir = folder.newFolder()
      val data = ByteArray(hz * 126) { (it * 31).toByte() }
      writer(dir, hz).use { w ->
        w.append(data, hz * 4 - 2)
        assertEquals(0L, w.saved)
        w.append(data.copyOfRange(hz * 4 - 2, hz * 4), 2)
        assertEquals(hz * 2L, w.saved)
        w.append(data.copyOfRange(hz * 4, hz * 5), hz)
        w.commit()
        assertEquals(hz * 5L / 2, w.saved)
        w.append(data.copyOfRange(hz * 5, data.size), data.size - hz * 5)
        w.commit()
      }
      assertEquals(2, dir.listFiles()!!.size)
      val scan = scanPcm(dir, id, hz)
      assertEquals(hz * 63L, scan.samples)
      assertFalse(scan.gap)
      PcmInput(scan.parts.single()).use { stream ->
        assertArrayEquals(data, stream.readBytes())
        assertEquals(-1, stream.read())
      }
      assertEquals(0, scanPcm(dir, UUID.randomUUID(), hz).parts.size)
    }
  }

  @Test fun unflushedTailIsNeverCounted() {
    val dir = folder.newFolder()
    writer(dir).use { w ->
      w.append(twoSeconds, twoSeconds.size)
      w.append(twoSeconds, twoSeconds.size - 2)
    }
    assertEquals(rate * 2L, scanPcm(dir, id, rate).samples)
  }

  @Test fun recoverTruncatedBlockWithoutMutatingSource() {
    val dir = folder.newFolder()
    seed(dir)
    val file = File(dir, "000000.pcm")
    val length = file.length() - 23
    RandomAccessFile(file, "rw").use { it.setLength(length) }
    repeat(2) {
      val scan = scanPcm(dir, id, rate)
      assertTrue(scan.damagedTail)
      assertFalse(scan.gap)
      assertEquals(rate * 4L, scan.samples)
      assertArrayEquals(twoSeconds + twoSeconds, PcmInput(scan.parts.single()).use { it.readBytes() })
      assertEquals(length, file.length())
    }
  }

  @Test fun damagedMiddleHeaderAndPayloadRemainSeparateParts() {
    for (position in listOf(0L, 42L, 1500L)) {
      val dir = folder.newFolder()
      seed(dir)
      corrupt(dir, 44L + twoSeconds.size + position)
      val scan = scanPcm(dir, id, rate)
      assertEquals(2, scan.parts.size)
      assertTrue(scan.gap)
      for (part in scan.parts) {
        assertArrayEquals(twoSeconds, PcmInput(part).use { it.readBytes() })
      }
    }
  }

  @Test fun detectPostScanCorruptionBeforeExport() {
    val dir = folder.newFolder()
    seed(dir)
    val stream = PcmInput(scanPcm(dir, id, rate).parts.single())
    corrupt(dir, 100)
    stream.use { assertThrows(CaptureError::class.java) { it.read() } }
  }

  @Test fun freeSpaceBudgetAllowsExportAndSafeStop() {
    assertEquals(0L, remainingSeconds(0L, 0L, rate))
    assertEquals(60L, remainingSeconds(102_880_000L, 0L, rate))
    assertEquals(60L, remainingSeconds(102_880_000L + 9600L * 30, rate * 30L, rate))
    assertTrue(remainingSeconds(446_000_000L, 0L, rate) >= 7200L)
    assertTrue(remainingSeconds(999_000_000L, 0L, 48000) >= 7200L)
  }
}
