import { useState, useEffect, useMemo } from "react";
import { C } from "../theme";
import { Card } from "../components/ui";
import { getClassQuizResults } from "../supabaseClient";
import { weakList } from "../quiz";

/* ===================================================================
   常错的字 —— 老师看本班谁总记不住哪些字词，好针对性复习。

   数据就是孩子做小测/订正时攒下来的那张记分表（kv 的 quiz:{名字}
   里的 __focus__），不另外采集。判定用和孩子那边「错题订正」完全
   一样的口径：错过、而且后来还没练回来。这样老师看到的和孩子订正
   单上的是同一批字，不会一个说还错一个说好了。

   全班汇总排在最前面：几个孩子一起错的那些字，才值得占用课堂时间。
   =================================================================== */
export default function WeakChars({ activeClassId, roster, profiles }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    const names = roster || [];
    if (!activeClassId || !names.length) { setData({}); return undefined; }
    let alive = true;
    setData(null);
    getClassQuizResults(activeClassId, names)
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setErr(String((e && e.message) || e)); });
    return () => { alive = false; };
  }, [activeClassId, roster]);

  const per = useMemo(() => {
    if (!data) return [];
    return (roster || []).map((nm) => {
      const row = data[nm];
      const focus = (row && row.__focus__) || {};
      const weak = weakList(focus);
      /* 做过几张卷子 —— 没做过的和「做了但全对」要分得开 */
      const papers = Object.keys(row || {}).filter((k) => k !== "__focus__").length;
      return { name: nm, weak, papers, focus };
    });
  }, [data, roster]);

  /* 全班一起错的 */
  const shared = useMemo(() => {
    const m = new Map();
    per.forEach((p) => p.weak.forEach((ch) => {
      if (!m.has(ch)) m.set(ch, []);
      m.get(ch).push(p.name);
    }));
    return Array.from(m.entries())
      .filter(([, who]) => who.length >= 2)
      .sort((a, b) => b[1].length - a[1].length);
  }, [per]);

  if (err) return <Card><p style={{ color: C.red }}>读不到小测记录：{err}</p></Card>;

  const didAny = per.some((p) => p.papers > 0);

  return (
    <Card>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          width: "100%", textAlign: "left", background: "none", border: "none",
          padding: 0, cursor: "pointer", minHeight: 44,
        }}
      >
        <span style={{ fontWeight: 800, fontSize: 17 }}>🎯 常错的字　{open ? "▾" : "▸"}</span>
        <span style={{ display: "block", fontSize: 13, color: "#8A8276", marginTop: 2 }}>
          孩子做小测时错过、而且还没练回来的字和词。孩子那边的「错题订正」练的就是这些。
        </span>
      </button>

      {open && !data && <p style={{ color: "#9C9382", marginBottom: 0 }}>正在读…</p>}

      {open && data && !didAny && (
        <p style={{ color: "#9C9382", marginBottom: 0 }}>
          这个班还没有人做过小测 —— 孩子学完五课，他那边才会出现小测。
        </p>
      )}

      {open && data && didAny && (
        <div style={{ marginTop: 12 }}>
          {shared.length > 0 && (
            <div style={{
              background: "#FFF6F4", border: `2px solid ${C.red}44`, borderRadius: 14,
              padding: "12px 14px", marginBottom: 14,
            }}>
              <b style={{ fontSize: 15, color: C.red }}>好几个孩子都错的 —— 建议课上一起讲</b>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                {shared.map(([ch, who]) => (
                  <span key={ch} title={who.join("、")} style={{
                    background: "#fff", border: `2px solid ${C.red}66`, borderRadius: 10,
                    padding: "4px 10px", fontSize: ch.length > 1 ? 17 : 22, fontWeight: 800,
                  }}>
                    {ch}
                    <span style={{ fontSize: 11, color: "#9C9382", fontWeight: 600, marginLeft: 4 }}>
                      {who.length}人
                    </span>
                  </span>
                ))}
              </div>
              <span style={{ fontSize: 12, color: "#8A8276" }}>
                鼠标停在字上能看到是哪几个孩子。
              </span>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {per.map((p) => (
              <div key={p.name} style={{
                display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap",
                borderBottom: `1px solid ${C.border}`, paddingBottom: 8,
              }}>
                <span style={{ fontWeight: 700, minWidth: 110 }}>
                  <span style={{ fontSize: 18, marginRight: 6 }}>
                    {(profiles && profiles[p.name] && profiles[p.name].avatar) || "🐼"}
                  </span>
                  {p.name}
                </span>
                {p.papers === 0 ? (
                  <span style={{ color: "#B9AF9D", fontSize: 14 }}>还没做过小测</span>
                ) : p.weak.length === 0 ? (
                  <span style={{ color: C.bamboo, fontSize: 14, fontWeight: 700 }}>
                    ✅ 没有要补的（做过 {p.papers} 张）
                  </span>
                ) : (
                  <span style={{ fontSize: 20, letterSpacing: 3, color: C.ink }}>
                    {p.weak.join(" ")}
                    <span style={{ fontSize: 12, color: "#9C9382", letterSpacing: 0, marginLeft: 8 }}>
                      {p.weak.length} 个 · 做过 {p.papers} 张
                    </span>
                  </span>
                )}
              </div>
            ))}
          </div>

          <p style={{ fontSize: 12, color: "#9C9382", marginTop: 10, marginBottom: 0 }}>
            孩子后来练对了，字会自己从这里掉下去 —— 不用手动清。
          </p>
        </div>
      )}
    </Card>
  );
}
