"""Package the isolated design mockup; does not build or modify the production GUI."""

from pathlib import Path
from html import escape
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent


def main() -> None:
    """Produce an offline HTML file, a review board, and a portable review archive."""
    css = (ROOT / "styles.css").read_text(encoding="utf-8").replace('@charset "UTF-8";', "")
    js = (ROOT / "app.js").read_text(encoding="utf-8")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    html = html.replace('<link rel="stylesheet" href="./styles.css">', f"<style>\n{css}\n</style>")
    html = html.replace('  <script src="./app.js" defer></script>\n', "")
    # Inline scripts ignore `defer`; initialize only after the DOM exists.
    html = html.replace("</body>", f"<script>\n{js}\n</script>\n</body>")
    (ROOT / "CADDForge-preview.html").write_text(html, encoding="utf-8")
    screens = [
        ("01", "Overview", "Active jobs, fresh results, and familiar starting points.", "overview"),
        ("02", "Tool catalog", "One entry point for every installed method.", "tools"),
        ("03", "Job setup · inputs", "Shared input sources and a persistent run summary.", "new/gnina/inputs"),
        ("04", "Job setup · method", "Tool-specific parameters inside a common setup flow.", "new/gnina/method"),
        ("05", "Shared compute", "Local and Slurm resources configured the same way.", "new/gnina/compute"),
        ("06", "Review and submit", "Inputs, scientific settings, and resources in one final review.", "new/gnina/review"),
        ("07", "Job history", "A compact, filterable view of the calculation registry.", "jobs"),
        ("08", "Molecular results", "A linked pose table, molecular scene, and artifact identities.", "job/cf-02642/results"),
        ("09", "Job monitoring", "Stage progress, child tasks, and explicit execution details.", "job/cf-02644/overview"),
        ("10", "Execution logs", "Combined logs with source selection and search.", "job/cf-02644/logs"),
        ("11", "RBFE network", "A specialized editor within the same setup and submission flow.", "new/rbfe/network"),
        ("12", "Settings", "Shared compute profiles and workspace preferences.", "settings"),
    ]
    cards = []
    for number, title, description, route in screens:
        url = f"CADDForge-preview.html?theme=light#/{route}"
        cards.append(f'''<article class="screen-card">
          <a class="screen-link" href="{escape(url)}" target="_blank" rel="noopener" data-screen-link data-route="{escape(route)}">
            <div class="frame-holder"><iframe src="{escape(url)}" title="{escape(title)} preview" loading="lazy" tabindex="-1" aria-hidden="true" data-route="{escape(route)}"></iframe></div>
            <div class="screen-copy"><span class="number">{number}</span><div><h2>{escape(title)}</h2><p>{escape(description)}</p></div><span class="open-arrow" aria-hidden="true">↗</span></div>
          </a></article>''')
    board = '''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CADDForge — Design review board</title><style>
      *{box-sizing:border-box}body{margin:0;background:#f4f7f7;color:#26393e;font:13px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}a{color:inherit;text-decoration:none}
      header,main{max-width:1530px;margin:auto;padding:40px 42px}header{display:flex;align-items:center;justify-content:space-between;gap:24px;padding-bottom:29px}.eyebrow{font-size:10px;letter-spacing:1.8px;color:#628d7f;font-weight:650}h1{font-size:30px;letter-spacing:-1px;font-weight:580;margin:9px 0}header p{font-size:12px;color:#73858b;margin:0;max-width:680px}.actions{display:flex;align-items:center;gap:10px;flex-shrink:0}.btn,select{font:11px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;border:1px solid #dbe5e2;border-radius:6px;padding:11px 14px;background:#fff;color:#496a62}.btn{background:#087d73;color:#fff;border-color:#087d73;font-weight:550}main{padding-top:0}.intro{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px;font-size:11px;color:#7b8d90}.intro span:first-child{color:#698478}.screens{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:23px}.screen-card{background:#fff;border:1px solid #dfe6e7;border-radius:9px;overflow:hidden;transition:transform .2s,border-color .2s;box-shadow:0 3px 12px #2a514204}.screen-card:hover{border-color:#94b5a7;transform:translateY(-2px)}.frame-holder{overflow:hidden;position:relative;width:100%;aspect-ratio:1440/980;background:#f6f8f9;border-bottom:1px solid #e5ece9}.frame-holder iframe{position:absolute;top:0;left:0;width:1440px;height:980px;transform-origin:top left;transform:scale(.45);border:0;pointer-events:none}.screen-copy{display:flex;align-items:center;gap:13px;padding:17px 19px}.number{font-size:11px;color:#91a59c;align-self:flex-start;padding-top:2px;font-variant-numeric:tabular-nums}.screen-copy h2{margin:0;font-size:13px;font-weight:600}.screen-copy p{margin:3px 0 0;color:#82918f;font-size:10px}.open-arrow{margin-left:auto;color:#799b8c;font-size:19px}.footer{font-size:11px;color:#7d9189;padding-top:29px}.footer strong{color:#597b6c;font-weight:550}a:focus-visible,select:focus-visible{outline:3px solid #4aa98b;outline-offset:3px}@media(max-width:1000px){header{align-items:flex-start}.actions{flex-direction:column;align-items:stretch}.screens{grid-template-columns:1fr}header,main{padding-left:24px;padding-right:24px}}@media(max-width:600px){header{display:block}.actions{margin-top:20px;flex-direction:row}.intro{display:block}.intro span{display:block}h1{font-size:25px}}
      </style></head><body><header><div><div class="eyebrow">CADDForge / DESIGN PROPOSAL 01</div><h1>A calmer place to do the science.</h1><p>A consistent workbench for setting up calculations, following execution, and exploring molecular results. Select a screen to open the interactive prototype.</p></div><div class="actions"><select id="theme" aria-label="Preview board theme"><option value="light">Light theme</option><option value="dark">Dark theme</option></select><a class="btn" href="CADDForge-preview.html#/overview" target="_blank" rel="noopener">Open interactive preview ↗</a></div></header><main><div class="intro"><span>12 screens · One shared design system</span><span>Live miniature previews · Illustrative data · Desktop viewport 1440 × 980</span></div><div class="screens">''' + "\n".join(cards) + '''</div><p class="footer"><strong>For design review.</strong> These are live views of the same prototype, not captured browser screenshots. Jobs, structures, scores, and resource availability are illustrative. The production GUI is unchanged.</p></main><script>
      const resize = () => document.querySelectorAll('.frame-holder').forEach(holder => { holder.querySelector('iframe').style.transform='scale('+(holder.clientWidth/1440)+')'; });
      if (typeof ResizeObserver !== 'undefined') { const observer=new ResizeObserver(resize);document.querySelectorAll('.frame-holder').forEach(holder=>observer.observe(holder)); }
      window.addEventListener('resize',resize);resize();
      document.getElementById('theme').addEventListener('change',event=>{const theme=event.target.value;document.querySelectorAll('iframe').forEach(frame=>frame.src='CADDForge-preview.html?theme='+theme+'#/'+frame.dataset.route);document.querySelectorAll('[data-screen-link]').forEach(link=>link.href='CADDForge-preview.html?theme='+theme+'#/'+link.dataset.route);});
      </script></body></html>'''
    (ROOT / "review-board.html").write_text(board, encoding="utf-8")
    with ZipFile(ROOT / "CADDForge-design-preview.zip", "w", ZIP_DEFLATED) as archive:
        for name in ("CADDForge-preview.html", "review-board.html", "REVIEW.txt"):
            archive.write(ROOT / name, name)
    print("Packaged standalone preview, 12-screen review board, and portable ZIP.")


if __name__ == "__main__":
    main()
