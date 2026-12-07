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
export default function WeakChars({ activeClassId, roster, profiles, maxLessonNo }) {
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
      /* 错过、但后来练回来了的 —— 老师想知道「他改过来了没有」，
         不能让这些字一练对就从眼前彻底消失。 */
      const fixed = Object.keys(focus)
        .filter((k) => (focus[k].w || 0) > 0 && !weak.includes(k));
      const papers = Object.keys(row || {}).filter((k) => k !== "__focus__").length;
      /* 考到过多少 —— 这个数字必须露出来。一张小测才考十个字，
         不写清楚的话老师会把「没考到」读成「都会」。 */
      return { name: nm, weak, fixed, papers, tested: Object.keys(focus).length };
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

  const taughtChars = (maxLessonNo || 0) * 10;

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
          孩子在小测和日常练习里错过的字词。「还要练」是还没练回来的，孩子那边的
          「错题订正」练的就是这些；「已改正」是错过但后来做对了的。
        </span>
      </button>

      {open && !data && <p style={{ color: "#9C9382", marginBottom: 0 }}>正在读…</p>}

      {open && data && !didAny && (
        <p style={{ color: "#9C9382", marginBottom: 0 }}>
          还没有记录 —— 孩子做了练习或小测之后，这里才会有东西。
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
                <span style={{ flex: "1 1 200px", minWidth: 0 }}>
                  {p.tested === 0 ? (
                    <span style={{ color: "#B9AF9D", fontSize: 14 }}>
                      还没有记录（没做过练习，也没做过小测）
                    </span>
                  ) : (
                    <>
                      {p.weak.length > 0 && (
                        <span style={{ display: "block", fontSize: 20, letterSpacing: 3, color: C.ink }}>
                          <span style={{ fontSize: 12, color: C.red, letterSpacing: 0, marginRight: 6, fontWeight: 700 }}>
                            还要练
                          </span>
                          {p.weak.join(" ")}
                        </span>
                      )}
                      {p.fixed.length > 0 && (
                        <span style={{ display: "block", fontSize: 17, letterSpacing: 2, color: "#8A8276" }}>
                          <span style={{ fontSize: 12, color: C.bamboo, letterSpacing: 0, marginRight: 6, fontWeight: 700 }}>
                            已改正
                          </span>
                          {p.fixed.join(" ")}
                        </span>
                      )}
                      {p.weak.length === 0 && p.fixed.length === 0 && (
                        <span style={{ color: C.bamboo, fontSize: 14, fontWeight: 700 }}>
                          考到的都对了
                        </span>
                      )}
                      {/* 分母是关键：没考到 ≠ 会 */}
                      <span style={{ display: "block", fontSize: 12, color: "#9C9382", marginTop: 2 }}>
                        一共考到过 {p.tested} 个字词
                        {taughtChars ? ` · 本班已教 ${taughtChars} 字` : ""}
                        {p.papers ? ` · 小测 ${p.papers} 张` : " · 还没做过小测"}
                        {taughtChars && p.tested < taughtChars * 0.5
                          ? "　（考到的还少，这里的结论只能当参考）" : ""}
                      </span>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>

          <p style={{ fontSize: 12, color: "#9C9382", marginTop: 10, marginBottom: 0 }}>
            孩子练对了，字会自己从「还要练」挪到「已改正」，不用手动清。
            没出现在这儿的字只是还没考到，不代表一定会。
          </p>
        </div>
      )}
    </Card>
  );
}
