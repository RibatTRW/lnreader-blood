// Prints what LNReader's own ChapterRowFormatter answers for the rows NOV-46 and NOV-47, one JSON line each. The
// short date of a language is Android's own, so the callback here only marks where it stands.
import com.margelo.nitro.nitrochapterlist.ChapterRow
import com.margelo.nitro.nitrochapterlist.chapter.ChapterRowFormat
import com.margelo.nitro.nitrochapterlist.chapter.ChapterRowFormatter
import java.io.File
import java.util.TimeZone

const val NOW = 1798711200000L // 2026-12-31 10:00 UTC, a Thursday
const val DAY = 86400000L

// The words record_novel_rows.test.tsx wrote, one kind on each line.
val WORDS = File(System.getenv("LNB_ROW_WORDS")).readLines().map { it.split("\t") }

fun q(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

fun formatter(titles: Boolean, date: String, relative: Boolean) = ChapterRowFormatter(
  ChapterRowFormat(
    showChapterTitles = titles, dateFormat = date, relativeDates = relative,
    chapterTitleTemplate = WORDS[0][0], progressTemplate = WORDS[1][0], sameDay = WORDS[2][0], lastDay = WORDS[3][0],
    nextDay = WORDS[4][0], lastWeek = WORDS[5], nextWeek = WORDS[6], monthsShort = WORDS[7],
  ),
  TimeZone.getTimeZone("UTC"), { NOW }, { "<short ${Math.floorDiv(it, DAY)}>" },
)

data class Given(val name: String, val number: String, val time: Long?, val text: String, val by: String, val progress: Double, val unread: Boolean)

fun main() {
  val rows = listOf(
    Given("The Gate", "1", NOW - 40 * DAY, "", "", 0.0, true),
    Given("The Gate", "4.5", NOW - 40 * DAY, "", "Team A", 42.0, true),
    Given("The Gate", "12", null, "3 days ago", "Team A", 42.0, false),
    Given("The Gate", "12", null, "", "Team A", 100.0, true),
    Given("The Gate", "", null, "", "", 7.0, true),
    Given("", "0", null, "", "", 0.0, false),
    Given("第3章 灯", "1000", NOW, "", "灯火組", 1.0, true),
  )
  val out = mutableListOf<String>()
  val given = rows.map { r ->
    val row = ChapterRow(1.0, r.name, r.number, r.time?.toDouble(), r.text, r.by, r.progress, r.unread, false, false)
    for (titles in listOf(true, false)) {
      val f = formatter(titles, "YYYY-MM-DD", true)
      out += q(f.title(row) + " | " + f.subtitle(row))
    }
    "{\"name\":${q(r.name)},\"number\":${q(r.number)},\"time\":${r.time},\"text\":${q(r.text)},\"scanlator\":${q(r.by)},\"progress\":${r.progress.toInt()},\"unread\":${r.unread}}"
  }
  println("{\"id\":\"NOV-46\",\"inputs\":{\"now\":$NOW,\"dateFormat\":\"YYYY-MM-DD\",\"rows\":[${given.joinToString(",")}]},\"expected\":[${out.joinToString(",")}]}")

  val times = (-8L..8L).map { NOW + it * DAY } + listOf(1798675200000L, 1798675199999L, 1798761599999L, 1798761600000L, 1709164800000L, 0L)
  val formats = listOf("default", "MM/DD/YY", "DD/MM/YY", "YYYY-MM-DD", "DD MMM YYYY", "MMM DD, YYYY")
  val labels = formats.flatMap { d ->
    listOf(true, false).map { relative ->
      val f = formatter(true, d, relative)
      "${q("$d/$relative")}:[${times.joinToString(",") { q(f.releaseDate(it)) }}]"
    }
  }
  println("{\"id\":\"NOV-47\",\"inputs\":{\"now\":$NOW,\"times\":[${times.joinToString(",")}],\"formats\":[${formats.joinToString(",") { q(it) }}]},\"expected\":{${labels.joinToString(",")}}}")
}
