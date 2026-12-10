"""Blue sent bubbles (the fork's layer): your own bubbles in an iMessage-like blue with white words.

Laid out in a real headless Chrome with the app's own stylesheets, in the light, dark and night themes: the bubble is the
theme's --mine blue, and every kind of words in it (plain, a link, inline code, a link's code, a quote, a code block, a
table, a reply's quote and a task quote) reaches 4.5:1 against what is really behind it, the bubble's blue with any
tint on top. The agent's bubbles keep their grey. It skips where no Chrome is found.
"""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import subprocess
import tempfile
import unittest

from test_bubble_width import CSS, chrome

MD = ('<p id="p">Plain words <a id="a" href="#">a link</a> and <code id="code">inline code</code> and '
      '<a href="#"><code id="acode">src/app.ts</code></a></p>'
      '<blockquote><p id="bq">a quoted line</p></blockquote>'
      '<div class="code block"><pre><code id="pre">const x = 1</code></pre></div>'
      '<table><tr><td id="td">a cell</td></tr></table>')

PAGE = """<!doctype html><html data-theme="{theme}"><head><meta charset="utf-8"><style>{css}</style></head><body>
<div class="chat"><div class="scroll" style="width:420px"><div class="msgs">
<div class="bw mine"><div class="bmv"><div class="b mine" id="mine"><button class="quote" id="quote">Replying to an earlier message</button>
<button class="quote qtask"><span class="qt1" id="qt1">Fix login</span><span class="qt2" id="qt2">shop</span></button>
<div class="md">{md}</div></div></div></div>
<div class="bw"><div class="bmv"><div class="b" id="theirs"><div class="md"><p>The agent's reply</p></div></div></div></div>
</div></div></div>
<pre id="out"></pre>
<script>
const rgba = s => {{ const m = s.match(/[\\d.]+/g).map(Number); return [m[0], m[1], m[2], m.length > 3 ? m[3] : 1] }}
const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3])).concat(1)
const lum = c => {{ const [r, g, b] = c.slice(0, 3).map(v => {{ v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }}); return .2126 * r + .7152 * g + .0722 * b }}
function behind(el) {{
  const stack = []
  for (let e = el; e; e = e.parentElement) {{ const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] === 1) break }}
  let bg = [255, 255, 255, 1]
  if (!stack.length || stack[stack.length - 1][3] < 1) bg = rgba(getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => `rgb(${{parseInt(r, 16)}},${{parseInt(g, 16)}},${{parseInt(b, 16)}})`))
  for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg)
  return bg
}}
const ratio = el => {{ const bg = behind(el), fg = over(rgba(getComputedStyle(el).color), bg); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); return +((a + .05) / (b + .05)).toFixed(2) }}
const out = {{ mineBg: getComputedStyle(document.getElementById('mine')).backgroundColor,
  theirsBg: getComputedStyle(document.getElementById('theirs')).backgroundColor,
  mineVar: getComputedStyle(document.documentElement).getPropertyValue('--mine').trim(), ratios: {{}} }}
for (const id of ['mine', 'p', 'a', 'code', 'acode', 'bq', 'pre', 'td', 'quote', 'qt1', 'qt2']) out.ratios[id] = ratio(document.getElementById(id))
document.getElementById('out').textContent = 'RESULT' + JSON.stringify(out) + 'END'
</script></body></html>"""


def measure(exe, theme):
    css = "".join(open(p, encoding="utf-8").read() for p in CSS)
    with tempfile.TemporaryDirectory() as d:
        page = os.path.join(d, "p.html")
        with open(page, "w", encoding="utf-8") as f:
            f.write(PAGE.format(css=css, theme=theme, md=MD))
        out = subprocess.run([exe, "--headless=new", "--use-mock-keychain", "--password-store=basic", "--no-sandbox",
                              "--disable-gpu", f"--user-data-dir={d}/u", "--window-size=800,900",
                              "--virtual-time-budget=2000", "--dump-dom", "file://" + page],
                             capture_output=True, text=True, timeout=60).stdout
    m = re.search(r"RESULT(.*?)END", out)
    if not m:
        raise AssertionError("no result from Chrome")
    return json.loads(m.group(1).replace("&quot;", '"'))


class BlueBubbles(unittest.TestCase):
    def setUp(self):
        self.exe = chrome()
        if not self.exe or not os.access(self.exe, os.X_OK):
            self.skipTest("no headless Chrome here")

    def test_sent_bubbles_are_blue_and_readable(self):
        blue = {"light": "rgb(0, 113, 227)", "dark": "rgb(10, 114, 232)", "night": "rgb(10, 114, 232)"}
        grey = {"light": "rgb(245, 245, 245)", "dark": "rgb(30, 30, 30)", "night": "rgb(23, 23, 23)"}
        for theme in ("light", "dark", "night"):
            with self.subTest(theme=theme):
                got = measure(self.exe, theme)
                self.assertEqual(got["mineBg"], blue[theme], got)
                self.assertEqual(got["theirsBg"], grey[theme], got)  # the agent's keep their grey
                for what, r in got["ratios"].items():
                    self.assertGreaterEqual(r, 4.5, f"{theme}: {what} is {r}:1 on the blue ({got})")


if __name__ == "__main__":
    unittest.main()
