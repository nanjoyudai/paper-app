# paper-app

Claude Codeを用いて作成した、arXiv APIを使って論文を検索・閲覧できるWebアプリ。

**公開URL**: https://paper-app-mu.vercel.app

## 目的

arXivに公開されている論文をキーワードで検索し、タイトル・著者・abstract・リンクなどを一覧表示する。まずは検索と表示のコア機能を作り、そこから機能を広げていく。

## 技術スタック

- [Next.js](https://nextjs.org)（App Router）
- TypeScript
- Tailwind CSS
- データソース:
  - [arXiv API](https://info.arxiv.org/help/api/index.html)（APIキー不要のXML/Atomフィード） — 論文検索
  - [Semantic Scholar Academic Graph API](https://api.semanticscholar.org/api-docs/graph)（APIキー不要、無認証は低レート制限） — 引用関係の取得
  - [Semantic Scholar Recommendations API](https://api.semanticscholar.org/api-docs/recommendations)（同上） — 類似論文のおすすめ
- DBキャッシュ層（Phase 1で追加）:
  - [Neon](https://neon.tech)（サーバーレスPostgres、無料枠あり） — `papers`/`authors`/`paper_authors`/`citations`/`recommendations`テーブル
  - [`@neondatabase/serverless`](https://github.com/neondatabase/serverless) — HTTP fetchベースのドライバ（Vercelのサーバーレス関数はTCPコネクションを保持できないため、コネクションプールではなくHTTPドライバを採用）
  - [Drizzle ORM](https://orm.drizzle.team) / [drizzle-kit](https://orm.drizzle.team/kit-docs/overview) — スキーマ定義・型付きクエリ・差分マイグレーションSQLの生成

## 設計方針

- **arXiv APIへのリクエストはサーバー側で行う。** arXiv APIはXML(Atom)を返しCORSの制約もあるため、Next.jsのRoute Handler（`app/api/search/route.ts`）で取得・パースし、JSONにしてクライアントに渡す。フロントから直接arXivを叩かない。
- **arXivの429にも指数バックオフで1回だけ自動リトライする。** Vercelのサーバーレス関数は他プロジェクトと共有のアウトバウンドIPを使うため、自分のリクエスト頻度が守られていても、同じIPからの合算アクセスでarXiv側の制限に達し429が返ることがある。`app/api/arxiv-client.ts`で`Retry-After`ヘッダー優先・指数バックオフ＋ジッターで1回再試行するようにし、失敗時は実際のステータスコードをサーバーログに残すようにした（従来は成功/失敗しか分からず、429か他の障害か区別できなかった）。
- **XMLパースには`fast-xml-parser`を使用。** 依存が軽く、素直にオブジェクトへ変換できるため採用。
- **検索画面はClient Component。** フォーム入力・ローディング・エラー状態を扱うため`app/page.tsx`は`"use client"`にし、`fetch`で自前のAPI Route（`/api/search`）を呼ぶ構成にした。
- **キーワードは複数入力欄＋AND/OR結合。** 1つの入力欄にスペース区切りで書かせるとarXiv APIのクエリ構文（`AND`/`OR`/`ANDNOT`を明示する必要がある）と食い違うため、キーワードごとに入力欄を分け、`term`パラメータを複数渡してサーバー側で`AND`/`OR`のどちらか一種類の演算子で結合する設計にした。
- **引用関係（先行研究／後続研究）は1段階のみ表示。** 「研究の系譜」を多段の引用グラフとして再帰的にたどると、外部APIの呼び出し回数が指数的に増えて複雑になるため、まずは選んだ論文が「引用している論文」「引用されている論文」を1段階分だけ日付順（古い順）に表示するスコープに絞った。arXivはAPIとして引用データを持たないため、この部分だけSemantic Scholar APIを別途利用している。
- **引用関係・類似論文は上位N件へ絞り、並び替え条件を選べる。** 1つの論文に対して引用/被引用が数十〜数百件になることがあり、そのまま全件出すと読みづらい。デフォルトは「多く引用されている論文ほど重要度が高い可能性が高い」という単純なヒューリスティックで`citationCount`（被引用数）順に上位を選ぶが、それ以外に「新しい順」「古い順」も選べるようにした（`app/api/citations/route.ts`の`selectTopN`、`app/api/related-papers-sort.ts`）。「古い順」はその分野で最初期の研究を見つけるのに、「新しい順」は最新の関連研究を見るのに使える。
  - 類似論文（recommendations）にはさらに「類似度順」（Semantic Scholarのモデルがもともと返してくる順序、デフォルト）も選べる。ただしcitationCount/新しい順/古い順を選んだ場合は、APIから取得済みの上位`limit`件（類似度順の候補）をその条件で並べ替えるだけで、類似度以外の基準で候補全体から選び直しているわけではない点に注意。
  - 件数（5/10/20/50）・並び替え条件の許容値は、フロント・両Route Handlerで使う定義をそれぞれ`app/api/related-papers-limit.ts`・`app/api/related-papers-sort.ts`に1箇所にまとめて共有している。
  - **年間被引用数（citationsPerYear）を追加**: 「引用している論文（citations側）」を被引用数で絞ると単に古い論文の方が有利になりやすい、という上記の注意点への実際の対策として、`citationCount / 経過年数`で並べる選択肢を追加した（`app/api/related-papers-sort.ts`の`citationsPerYearScore`）。経過年数は最低1年として扱い、出たばかりの論文のスコアが分母の小ささで過剰に跳ね上がらないようにしている。公開日が不明な論文はスコア0（最下位）として扱う。
- **Semantic Scholarへのレスポンスはサーバー側でメモリキャッシュする。** 無認証APIはレート制限がかなり低く、同じ論文の引用/類似論文を何度も開閉するだけですぐ429（Too Many Requests）になっていたため、`app/api/semantic-scholar-cache.ts`にURL単位のキャッシュを用意し、citations・recommendations両方のRoute Handlerで共有している。TTLは24時間（citationデータは数日単位でしか変わらないため）。サーバープロセスが再起動すると消える程度の簡素な実装で今は十分。
  - **同時リクエストの一本化（in-flight coalescing）**: 同じURLへのリクエストが完了前に重なった場合（例: 関係マップを開くとcitations/recommendationsを同時に要求する）、2本目以降は新たに外部APIを叩かず、進行中のPromiseを共有する。
  - **上流への直列リクエスト**: Semantic Scholarの無認証プールは概ね秒1リクエスト程度のため、実際の外部リクエストは最短1.1秒間隔で直列に送るキュー（`arxiv-client.ts`と同じ考え方）を追加した。
  - **429時のstale-on-error**: 新規取得が429などで失敗した場合、期限切れでも古いキャッシュがあればそれを返し、エラーをそのままユーザーに見せないようにした（少し古い情報でもエラー画面よりまし、という判断）。この場合は5分間だけ再試行を控える。
  - **Next.jsのData Cacheも併用**: `fetch`に`next: { revalidate }`を指定し、Vercelのサーバーレス環境でインスタンスをまたいでもキャッシュが多少なりとも効くようにした（自前のメモリキャッシュはインスタンスごとにリセットされてしまうため）。
- **Postgres（Neon）によるDBキャッシュ層を追加（Phase 1）。** 上記のメモリキャッシュ・Data Cacheはいずれもサーバーレスインスタンスに紐づき、コールドスタートで消える。arXiv検索結果・Semantic Scholarの引用関係/類似論文を`app/lib/db/schema.ts`のテーブル（`papers`/`authors`/`paper_authors`/`citations`/`recommendations`）にupsertして永続化し、TTL内であれば外部APIに一切アクセスせずDBから返すようにした（`app/lib/db/queries.ts`の`getCachedCitations`/`getCachedRecommendations`）。
  - **HTTPドライバを採用**: Vercelのサーバーレス関数は素のTCPコネクションプールを保持できない（インスタンスごとに使い捨てで、コネクションが枯渇しやすい）ため、TCP接続を張らずfetchでクエリを発行する`@neondatabase/serverless`の`neon-http`ドライバ（`drizzle-orm/neon-http`）を使う。
  - **DB未設定でも壊れない設計**: `DATABASE_URL`が未設定の場合、`app/lib/db/client.ts`の`getDb()`は`null`を返し、各Route HandlerはDBキャッシュを単にスキップしてこれまで通り外部APIを直接叩く。DB接続自体がエラーになった場合も同様に`catch`でDBキャッシュ不使用にフォールバックし、検索・引用関係・類似論文の機能自体は落ちないようにしている。
  - **TTLはデータの性質で分けた**: 引用関係・類似論文は`app/lib/db/queries.ts`で7日（`CITATIONS_TTL_MS`/`RECOMMENDATIONS_TTL_MS`）。arXiv側のメタデータ（title/summary/publishedAt）は検索するたびに`upsertSearchResults`で常に最新化するため、明示的なTTLは設けていない。
  - **引用edgeの一意キーにSemantic ScholarのpaperIdを使う**: `fields`で明示的に指定しなくてもS2 APIは各論文オブジェクトに`paperId`を含めて返してくるため、arXiv IDを持たない引用相手でも安定した一意キーとして使える（`citations`/`recommendations`テーブルのunique制約）。
  - **マイグレーションは差分SQLファイルとして`drizzle/`配下に保存**: `npm run db:generate`で`schema.ts`との差分から生成し、Gitで履歴管理する。
  - **429の指数バックオフ**: Semantic ScholarのAPIキー未設定時、429が返ってきた場合のリトライを従来の「1.5秒後に1回だけ」から、`Retry-After`ヘッダー優先・指数バックオフ＋ジッターで最大2回に強化した（`app/api/semantic-scholar-cache.ts`の`backoffDelayMs`）。Vercelのサーバーレス関数の実行時間上限を超えないよう、待ち時間の上限も設けている。
- **recommendationsは常に上限件数まで一度だけ上流を取得する。** 当初は表示件数（`limit`）をそのままSemantic Scholarへのリクエストにも使っていたため、UIで件数を変えるたびに別クエリとして扱われ、キャッシュが効かず何度も外部APIを叩いていた。`limit`に関わらず常に上限（50件）を1回取得してサーバー側キャッシュに乗せ、実際に返す件数はその後ローカルで切り詰めるように変更した（`app/api/recommendations/route.ts`）。これにより「一度取得した情報を覚えておいて、表示件数や並び替えを変えても外部APIを再度叩かない」を徹底している。
- **画面側でも取得済みデータを使い回す。** 引用関係・類似論文・関係マップ（後述）は同じ論文の同じ`limit`/`sortBy`のデータを必要とすることが多いため、`PaperCard.tsx`の`useExpandableFetch`に`ensureLoaded`を用意し、同一の組み合わせで既に取得済みならfetchし直さないようにした。
- **関係マップはSVGで自前実装し、ライブラリは追加しない。** 可視化したいのは「選んだ論文を中心に、先行研究・後続研究・類似論文がつながった星型（ego network）」であり、ノード同士の力学的な配置（force-directed layout）は不要。react-force-graphやCytoscape.jsのような専用ライブラリを入れるとSSR対応やバンドルサイズの考慮が増えるため、素のSVGで実装（`app/components/RelationMap.tsx`）した。縦軸は発表時期（時系列レイアウト）、色は`dataviz` skillの検証済みカテゴリカルパレットから3色（青=引用している論文、緑=引用されている論文、黄=類似論文）を採用し、`app/globals.css`にCSS変数として定義してライト/ダークモードに対応させている。近い時期の論文はグループ化して横に並べ、先行研究/後続研究は選んだ論文の発表時期を表す基準線を絶対に越えないよう配置している（詳細は変更履歴を参照）。
- **APIルートには簡易的な同一オリジンチェックを入れている。** `/api/search`・`/api/citations`・`/api/recommendations`は誰でも直接叩けるURLのため、他サイトに埋め込まれてブラウザ経由で大量にアクセスされると、こちらのarXivへのリクエスト枠やSemantic ScholarのAPIキー割り当てが消費されてしまう。`app/api/require-same-origin.ts`でOriginヘッダーが自ドメインと一致しない場合は403を返すようにした。ブラウザ以外からのリクエスト（curlやサーバー間通信）はOriginを送らないことが多く判定できないため許可しており、強固な認証ではなく簡易的な抑止策という位置づけ。
- 状態管理はまず素朴に（React標準の`useState`）で組み、複雑化したら都度検討する。
- **外部依存のない純粋関数だけユニットテスト（Vitest）でカバーしている。** APIルート全体（arXiv/Semantic Scholar/DBに依存）の統合テストはモック整備のコストが高いため今回は見送り、`extractKeywords`・`extractArxivId`・`parseLimit`・`parseSortBy`・`citationsPerYearScore`など入出力が決まっている純粋関数だけを対象にした。`npm test`で実行できる。
- **キーワード抽出はLLM APIを使わず、abstractの単語頻度による軽量ヒューリスティックにした。** 要約・キーワード抽出はLLM APIで実装する案もあったが、外部APIをもう一つ増やすとarXiv/Semantic Scholarと同様のレート制限・障害リスクが増える（キーワード抽出はabstractが既に手元にあるので、そもそも新しい外部アクセスを必要としない）。`app/lib/keywords.ts`でstopword除去後の出現頻度上位N件を返すだけの単純な実装にし、`PaperCard.tsx`でクリックするとそのキーワードで再検索できるようにした（`page.tsx`の`searchForPaper`を関係マップのノードクリックと共用）。AI要約機能自体は未実装で、その旨をUI上に明記している（動いていないものを動いているように見せない）。

## 読書ノート機能の設計

論文を「検索して眺める」だけでなく「読んで整理し、論文同士のつながりを把握する」ための機能（`/notes`）。

- **保存先はサーバーのDBではなくブラウザのlocalStorage。** 公開デプロイにはログイン機能がないため、Neonにノートを書き込むと誰のノートでも誰でも読み書きできてしまう。ノートは個人のメモという性質上、端末内に閉じた保存にし、別端末へはJSONの書き出し/読み込みで持ち運ぶ方式にした（`app/lib/notes/store.ts`）。認証を入れるならDBへの移行を検討するが、今は「動く個人ツール」を優先した。
  - `useSyncExternalStore`でlocalStorageを購読し、検索画面（「ノートに追加」ボタン）とノート画面、別タブの間で状態が自動的に揃うようにしている。サーバー描画時は`null`（未読み込み）を返し、「0件」と「まだ読んでいない」を区別する。
- **読み込み（インポート）は上書きではなく統合。** 同じ論文のノートが手元とファイルの両方にある場合は`updatedAt`が新しい方を残す（`mergeNotesData`）。古いバックアップを読み込んで最新の編集を消してしまう事故を防ぐため。引用情報の取得は「編集」ではないので`updatedAt`を更新しない。
- **記入欄は自由記述1つではなく定型6項目**（解きたい問題／手法／データセット・実験設定／結果／疑問点・限界／自由メモ、`app/lib/notes/model.ts`の`NOTE_FIELDS`）。毎回同じ観点で読むと論文同士を比較しやすく、関連研究の章を書くときの素材にもなる。
- **ノート同士の引用関係は、追加時に1回だけ取得して手元で計算する。** ノート追加時に`/api/paper-links`でその論文の引用先・引用元のarXiv IDを全件取得してノートに保存しておき、グラフの辺はクライアント側で計算する（`app/lib/notes/graph.ts`の`buildNoteEdges`）。ノートを増やすたびに全ノート分のAPIを叩き直さずに済む。
  - **向きは両側から判定**: 「AのreferencesにB」でも「BのcitationsにA」でもA→Bの辺とする。S2の429などで片方の論文の取得に失敗していても、もう片方の情報から辺を拾える。取得に失敗したノートは`referenceArxivIds: null`（未取得）として残し、ノート画面から再取得できる。
  - **既存のキャッシュを共有**: 引用関係の取得は`/api/citations`と同じ処理（`app/api/s2-citations.ts`の`fetchCitations`、DBキャッシュ→メモリキャッシュ→S2）を通すため、引用関係を開いたことのある論文をノートに追加しても、S2へ二重にリクエストしない。
  - **arXiv IDを持つ論文同士だけ**: 現状のIDがarXiv IDベースのため（「既知の制約: citationsテーブル」と同じ理由）、会議録などarXivに無い論文を介した関係は表示できない。UI上にもその旨を明記している。
- **グラフの辺は3種類**: 引用（実線＋矢印）、手動リンク（破線、引用関係はないが自分の中で関連づけたいもの）、共通タグ（点線、表示の切り替え可）。引用データだけでは表せない「自分の頭の中のつながり」も残せるようにした。
- **グラフはライブラリを追加せずSVG＋自前の力学モデル**（Fruchterman–Reingold）で描く。関係マップと同じ方針で、ノートは多くても数百件の想定なのでO(n²)で十分。
  - **乱数を使わない決定的な配置**（初期位置は円周上に固定）: 開くたびに位置が変わると「どこに何があったか」を覚えられないため。メモ本文の編集では配置を再計算しない。
  - **シミュレーション中は枠でクリップせず、最後に縦横同じ倍率で枠に収める**: 最初は毎ステップ枠内に押し込んでいたが、ノードが枠の端に溜まって重なることが実際の画面で分かったため変更した。
- **配色**: 読書状況（読みたい／読書中／読了）は、関係マップで`dataviz` skillのvalidatorを通した3色をそのまま使う（ライト/ダーク両方でCVD分離・明度帯はPASS）。ライトモードでは緑・黄の背景とのコントラストが3:1未満（WARN）のため、ノードには必ず文字ラベル（背景色の縁取り付き）と凡例を添え、色だけに頼らない。一覧ビューがグラフの表形式の代替を兼ねる。
- **URL貼り付けは表記ゆれを吸収**: `parseArxivInput`（`app/lib/arxiv-id.ts`）で`abs`/`pdf`/`html`のURL、バージョン番号付き、`arXiv:`プレフィックス、旧形式ID（`hep-th/9901001`）を受け付ける。
- **arXiv以外の論文（DOI・手入力）にも対応**（v2）: 共感覚研究のように主要な論文が学術誌・国内学会にあり、arXivに載っていない分野では、arXiv専用のままでは使えなかった。
  - **ノートのキーを`id`に一般化**: arXiv論文は従来通りarXiv IDそのもの（検索画面の「ノートを開く」リンクや既存データと互換）、DOIのみの論文は`doi:<doi>`、手入力の論文は`manual:<uuid>`。`arxivId`・`doi`はキーとは別の項目として持つ。
  - **DOIの書誌はCrossref REST API**（APIキー不要、`app/api/crossref-client.ts`）から取る。Crossrefは連絡先付きのUser-Agentを推奨しているが、個人のメールアドレスは送らず、アプリのURLで識別できるようにしている。abstractはJATS XMLで返るため平文に直す（無い論文も多い）。
  - **引用関係は識別子の集合で照合**: 同じ論文がarXiv版とDOIの両方を持つことがあるため、引用先/引用元はarXiv IDと`doi:<doi>`の両方を識別子として保存し（`app/api/s2-identifiers.ts`）、ノート側もarXiv ID・DOIのどちらでも引けるよう索引を作る（`buildIdentifierIndex`）。学術誌の論文がarXiv論文をDOIで引用していても辺がつながる。ノート追加時の重複判定にも同じ索引を使う。
  - **`/api/paper-links`はDBキャッシュを使わない**: `citations`テーブルはarXiv IDしか保存していない（DOIの列が無い）ため、DBキャッシュ経由だとDOIで照合すべき辺が欠ける。識別子だけの軽いfieldsでSemantic Scholarを直接（メモリキャッシュ付きで）引くようにした。`/api/citations`とキャッシュを共有しなくなるトレードオフはあるが、照合の正しさを優先した。
  - **手入力の論文は引用関係を自動取得できない**ので「未取得」ではなく「関係なし」で始め、再取得ボタンも出さない。手動リンクでつなぐ。
  - **既存データの自動変換**: localStorageやエクスポートしたv1形式（`arxivId`がキー、`referenceArxivIds`）は、`sanitizeNote`が読み込み時にv2へ変換する。保存キー（`paper-app:notes:v1`）は変えていない（変えると既存ノートが見えなくなるため）。
- **arXiv版と出版版を同じノートとして扱う**: Semantic Scholarは同じ論文のプレプリントと出版版を1つのレコードにまとめ、`externalIds`にArXivとDOIを両方持つ。`/api/paper-links`でこの論文自身の識別子（`self`）も返し、ノート追加時には書誌の取得と並行してこれを取って、どちらの識別子でも既存ノートと一致すれば追加しない。arXiv論文に付くarXiv自身のDOI（`10.48550/arxiv.*`）は出版版ではないので採らない。
  - **既にできてしまった重複は統合できる**: 識別子が1つでも一致するノートがあると、ノート画面に「同じ論文のノートが別にあります」と表示し、「このノートに統合する」で1件にまとめる（`mergeDuplicateNotes`）。記入内容は消さずにつなげ、タグ・リンクは和集合、読書状況は進んでいる方、書誌は**出版版（掲載誌のある方）を優先**する（論文で引用するのは通常出版版のため）。古いノートはDOIを知らないことがあるので、「引用情報を再取得」でDOIが分かると重複として表示される。
- **日付は分かっている精度で保存・表示**: 年だけの手入力やCrossrefの欠けた月日を1で埋めると「2023/1/1」のように実在しない精度で表示されるため、`"2023"`・`"2017-05"`のまま保存し、`formatPublished`で「2023」「2017/5」と表示する。それ以前に埋めて保存した値（`YYYY-01-01T00:00:00Z`）は年だけとして扱う（arXivの日時は時刻まで入っているので、これに当てはまるのは埋めた値だけ）。
- **グラフのラベルは「Itoh 2017」形式**: タイトルは長く、近いノード同士で重なって読めなかったため、第一著者の姓＋年（3人以上は「et al.」）にし、同じ表記が重なったら文献リストの慣習どおり「2017a」「2017b」とする（`shortLabels`）。日本語の著者名は姓が先なので先頭を使う。タイトル全文はツールチップに出す。
- リンク先の無い手入力の論文は、タイトルをリンクにせずただの見出しにする。
- 選択中のノートはURLの`?id=`に反映し、リロードや検索画面の「ノートを開く」リンクで同じノートを開ける。

### インポート用JSONの形式

「読み込み」は、書き出したファイルだけでなく手で作ったJSONも受け付ける（他のツールやAIで論文リストからノートをまとめて作る用途）。`{ "version": 2, "notes": { ... } }`形式か、ノートの配列のどちらでもよい。必須は`title`だけで、それ以外は省略すると既定値で埋まる。

```json
[
  {
    "doi": "10.1038/s41598-017-18150-y",
    "title": "Musical pitch classes have rainbow hues in pitch class-color synesthesia",
    "authors": ["Kosuke Itoh", "Honami Sakata", "Ingrid L. Kwee", "Tsutomu Nakada"],
    "published": "2017-12-19",
    "venue": "Scientific Reports",
    "status": "toRead",
    "tags": ["2ステップ仮説"],
    "fields": {
      "problem": "", "method": "", "datasets": "", "results": "", "questions": "",
      "memo": "抄録のみ確認"
    }
  },
  { "arxivId": "2308.04381", "title": "..." },
  { "title": "DOIの無い国内学会の発表", "authors": ["伊藤"], "venue": "日本認知科学会大会" }
]
```

- **キー**: `id`が無ければ`arxivId`→`doi:<doi>`→`manual:<タイトルのハッシュ>`の順に決まる。同じタイトルの手入力論文を2回読み込んでも二重にならない。
- **`status`**: `toRead`（読みたい）／`reading`（読書中）／`done`（読了）。
- **`fields`**: `problem`（解きたい問題）／`method`（手法）／`datasets`（データセット・実験設定）／`results`（結果）／`questions`（疑問点・限界）／`memo`（自由メモ）。
- **引用関係**（`referenceIds`/`citationIds`）は書かなくてよい。arXiv ID・DOIのある論文は、ノート画面の「取得する」で後から取れる。
- 同じキーのノートが既にある場合は`updatedAt`が新しい方が残る。`updatedAt`を書かないと古い扱いになり、手元のノートは上書きされない。

## 実装済み機能

- `GET /api/search`: arXiv APIへ問い合わせ、1ページ20件を返すRoute Handler（`app/api/search/route.ts`）
  - `term`: 検索キーワード（複数指定可、例: `term=quantum&term=computing`）
  - `operator`: `AND` | `OR`（複数キーワードの結合方法、省略時は`AND`）
  - `sortBy`: `relevance` | `submittedDate` | `lastUpdatedDate`（省略時は`relevance`）
  - `sortOrder`: `descending` | `ascending`（省略時は`descending`）
  - `start`: 何件目から取得するか（省略時は`0`、ページネーション用）
  - レスポンスに`totalResults`（検索条件に一致する全件数）も含み、画面側で「もっと読み込む」の要否を判断する
- `GET /api/citations`: Semantic Scholar APIから引用情報を取得するRoute Handler（`app/api/citations/route.ts`）
  - `arxivId`: arXiv ID（例: `2201.00978`、バージョン番号なし）
  - `limit`: `5` | `10` | `20` | `50`（省略時は`5`）
  - `sortBy`: `citationCount` | `citationsPerYear` | `newest` | `oldest`（省略時は`citationCount`。`similarity`が来た場合は`citationCount`と同じ扱い）
  - この論文が引用している論文（references）／この論文を引用している論文（citations）を、それぞれ`sortBy`の基準で上位`limit`件選んで返す（`citationCount`の場合は選んだ後さらに公開日の昇順に並べ替える）
- `GET /api/recommendations`: Semantic Scholar Recommendations APIから類似論文を取得するRoute Handler（`app/api/recommendations/route.ts`）
  - `arxivId`: arXiv ID
  - `limit`: `5` | `10` | `20` | `50`（省略時は`5`）
  - `sortBy`: `similarity` | `citationCount` | `citationsPerYear` | `newest` | `oldest`（省略時は`similarity`）
  - 引用関係ではなく、Semantic Scholar側のモデルが算出した「似ている論文」を`sortBy`の基準で並べて返す
- トップページ（`app/page.tsx`）: キーワードを複数追加できる検索フォーム（AND/OR切り替え、並び順選択付き）と、タイトル・著者・公開日・abstract・引用関係／類似論文／関係マップの開閉ボタンを表示する結果一覧（`app/components/PaperCard.tsx`）、および「もっと読み込む」によるページネーション
- 関係マップ（`app/components/RelationMap.tsx`）: 選んだ論文を中心に、引用している論文・引用されている論文・類似論文をSVGの時系列レイアウト（縦軸＝発表時期、横3レーン）で可視化。近い時期の論文はグループ化して横に並べ、先行研究／後続研究は選んだ論文の発表時期を表す基準線を越えない配置になっている。ノードの大きさは被引用数、色はカテゴリを表す。デスクトップではホバー、タッチデバイスでは1回目のタップで詳細ツールチップを表示し、もう一度クリック/タップするとこのサイト内でその論文を検索、論文名をクリックするとarXivのページへ移動する。
- `GET /api/paper`: arXiv ID・URL、またはDOI・doi.orgのURL（`q`、互換のため`arxivId`も可）を1つ受け取り、その論文のメタデータ（`arxivId`/`doi`/`title`/`authors`/`published`/`venue`/`summary`/`link`）を返すRoute Handler（`app/api/paper/route.ts`）。arXivは`id_list`、DOIはCrossrefから取得。見つからなければ404
- `GET /api/paper-links`: ある論文（`arxivId`または`doi`）の引用先/引用元の識別子（arXiv IDと`doi:<doi>`）を全件返すRoute Handler（`app/api/paper-links/route.ts`）。読書ノート同士の引用関係の計算に使う。S2に未登録の論文（404）は「引用関係なし」として空配列を返す
- 読書ノート（`app/notes/page.tsx`）: arXivのURL/ID・DOIの貼り付け、手入力、または検索結果の「ノートに追加」でノートを作成。定型6項目の記入欄・読書状況・タグ・手動リンク、テキスト/状況/タグでの絞り込み、一覧と関係グラフ（`app/components/notes/NotesGraph.tsx`）の切り替え、JSONの書き出し/読み込みに対応。データはブラウザのlocalStorageに保存
- Postgres（Neon）DBキャッシュ層（`app/lib/db/`）: arXiv検索結果とSemantic Scholarの引用関係/類似論文をDBにupsertし、TTL内なら外部APIを一切叩かずDBから返す。`DATABASE_URL`未設定時は自動的に無効化され、これまで通り外部APIを直接叩く（後方互換）。詳細は下記「データベースキャッシュ層（Phase 1）」を参照。

## ディレクトリ構成

```
app/
  page.tsx                          トップページ（検索フォーム＋結果一覧、Client Component）
  components/PaperCard.tsx          論文1件の表示（引用関係・類似論文・関係マップの開閉を含む、Client Component）
  components/RelationMap.tsx        引用関係・類似論文をSVGで可視化するコンポーネント
  api/search/route.ts               arXiv APIを叩き、JSONを返すRoute Handler（検索結果をDBにもupsertする）
  api/arxiv-client.ts                arXiv APIへのリクエスト間隔制御・キャッシュ・User-Agent付与
  api/citations/route.ts            Semantic Scholar APIから引用関係を取得するRoute Handler（DBキャッシュ優先）
  api/recommendations/route.ts      Semantic Scholar APIから類似論文を取得するRoute Handler（DBキャッシュ優先）
  api/semantic-scholar-cache.ts     Semantic Scholar APIレスポンスの簡易メモリキャッシュ・429指数バックオフ（両Route Handlerで共有）
  api/related-papers-limit.ts       引用関係・類似論文の表示件数（5/10/20/50）の共有定義
  api/related-papers-sort.ts        引用関係・類似論文の並び替え条件（被引用数/新しい順/古い順/類似度）の共有定義
  api/require-same-origin.ts        APIルート向けの簡易同一オリジンチェック
  notes/page.tsx                    読書ノート画面（一覧/グラフ＋編集、Client Component）
  notes/layout.tsx                  読書ノート画面のmetadata
  components/notes/NoteEditor.tsx   ノート1件の編集フォーム（定型欄・状況・タグ・関連ノート・手動リンク）
  components/notes/NotesGraph.tsx   ノート同士の関係グラフ（SVG）
  components/notes/ManualAddForm.tsx DOIの無い論文の手入力フォーム
  api/paper/route.ts                arXiv ID/URL・DOIから1件のメタデータを返すRoute Handler
  api/paper-links/route.ts          引用先/引用元の識別子（arXiv ID・DOI）を全件返すRoute Handler
  api/crossref-client.ts            Crossref REST APIからDOIの書誌情報を取得・整形
  api/s2-identifiers.ts             S2の論文一覧からarXiv ID・DOIの識別子を取り出す
  api/s2-citations.ts               S2の引用関係取得（DBキャッシュ→S2→DB書き戻し）。/api/citationsが使う
  api/arxiv-parse.ts                arXiv Atomフィードのパース。/api/searchと/api/paperで共有
  lib/arxiv-id.ts                   Paper.id（arXiv abs URL）からarXiv IDを取り出す共有関数、貼り付けられたID/URLの解釈
  lib/paper-id.ts                   DOIの正規化、貼り付けられたID/URLの判別（arXiv/DOI）、識別子の形式
  lib/notes/model.ts                ノートのデータモデルと純粋関数（検証・v1からの変換・統合・手動リンク・検索）
  lib/notes/graph.ts                ノート間の辺の計算と、決定的な力学レイアウト
  lib/notes/store.ts                localStorageへの保存とReactからの購読（useSyncExternalStore）
  lib/db/schema.ts                  Drizzleスキーマ定義（papers/authors/paper_authors/citations/recommendations）
  lib/db/client.ts                  Neon(HTTPドライバ)への遅延接続。DATABASE_URL未設定時はnullを返す
  lib/db/queries.ts                 DBキャッシュの読み書き（TTL判定、upsert、citations/recommendations変換）
drizzle/                            drizzle-kit generateで生成した差分マイグレーションSQL（Gitで履歴管理）
drizzle.config.ts                   drizzle-kitの設定（スキーマの場所・出力先・接続情報）
```

## データベースキャッシュ層（Phase 1）

### なぜ追加したか

`app/api/arxiv-client.ts`・`app/api/semantic-scholar-cache.ts`のメモリキャッシュはサーバーレスインスタンスのプロセスメモリ上にしかなく、Vercelでコールドスタートが起きるたびに事実上リセットされる。同じ論文の引用関係・類似論文を開くたびに、インスタンスが変わるだけでSemantic Scholarへ再度アクセスしてしまう可能性があった。これをインスタンスをまたいで永続化するため、Postgres（Neon）にキャッシュを持つようにした。

### スキーマ（`app/lib/db/schema.ts`）

| テーブル | 役割 |
|---|---|
| `papers` | arXiv論文のメタデータ（title/summary/publishedAt/link）＋S2由来の`citationCount`・各データの最終取得時刻 |
| `authors` / `paper_authors` | 著者名と論文の多対多（`position`で著者順を保持） |
| `citations` | 引用の有向エッジ。`direction`が`reference`（この論文が引用している）か`citation`（この論文を引用している）かを1テーブルで表現。相手側のSemantic Scholar `paperId`を一意キーにする（`fields`に指定しなくてもS2 APIが常に返す値のため、arXiv IDがない相手にも使える） |
| `recommendations` | 類似論文（Recommendations API）。`rank`でS2が返す類似度順を保持 |

`papers.summary`はnull許容: 引用関係/類似論文経由で先に作られる行（`ensurePaperStub`）にはabstractがなく、arXiv検索でその論文自体を取得したときに初めて埋まる。

### TTL方針

| データ | TTL | 理由 |
|---|---|---|
| `papers`のtitle/summary/publishedAt | なし（検索のたびに`upsertSearchResults`で最新化） | arXiv検索は元々レート制限・キャッシュ済みで、追加のTTL管理をする必要性が薄いため |
| `citations`（引用関係） | 7日（`CITATIONS_TTL_MS`） | 被引用数・引用関係は数日単位でしか変わらない一方、S2の無認証レート制限は厳しいため、長めに設定して外部アクセス自体を減らす |
| `recommendations`（類似論文） | 7日（`RECOMMENDATIONS_TTL_MS`） | S2モデルの推薦結果自体があまり頻繁に変わらないため |

TTLの判定は`papers.s2FetchedAt`（citations用）・`papers.recommendationsFetchedAt`（recommendations用）を見て行う（`app/lib/db/queries.ts`）。TTL内なら`citations`/`recommendations`テーブルから直接組み立てて返し、Semantic Scholarには一切アクセスしない。

### DB未設定時のフォールバック

`DATABASE_URL`が設定されていない場合、`app/lib/db/client.ts`の`getDb()`が`null`を返し、各Route HandlerはDBキャッシュの読み書きを丸ごとスキップして、Phase 1以前と同じ挙動（外部APIを直接叩く）に戻る。DB接続自体がエラーになった場合も同様に`catch`で握りつぶしてフォールバックするため、DBの設定ミスや障害がアプリ全体を壊すことはない。

### セットアップ手順

1. [Neon](https://neon.tech)で無料プロジェクトを作成する（またはVercel Marketplace経由の「Vercel Postgres」統合でも同じくNeonが使われる）。
2. Neonのダッシュボードから接続文字列（`postgresql://...`）をコピーする。
3. `.env.local.example`を`.env.local`にコピーし、`DATABASE_URL`に貼り付ける。
4. マイグレーションを適用する:
   ```bash
   npm run db:migrate
   ```
5. 開発サーバーを再起動する（`npm run dev`）。

スキーマを変更した場合は `npm run db:generate` で差分SQLを`drizzle/`に生成し、レビュー後にコミットしてから`npm run db:migrate`を実行する。

Vercelにデプロイする場合は、Vercelプロジェクトの環境変数に同じ`DATABASE_URL`を設定する（Vercel PostgresやNeonのVercel統合を使えば自動で設定される）。

### 動作確認の手順

DBなしでも壊れていないことの確認（後方互換性）:
1. `.env.local`に`DATABASE_URL`を設定しない状態で`npm run dev`を起動する。
2. 検索・引用関係・類似論文・関係マップがこれまで通り動くことを確認する（コンソールにDB関連のエラーが出ないこと）。

DBキャッシュが効くことの確認:
1. `DATABASE_URL`を設定し、`npm run db:migrate`を実行する。
2. `npm run dev`で論文を検索し、ある論文の「引用関係を見る」を開く。ネットワークタブで`/api/citations`が呼ばれ、レスポンスが返ることを確認する（1回目はDBキャッシュがないのでSemantic Scholarへ実際にアクセスする）。
3. Neonのダッシュボード（SQL Editor）または`psql`で以下を実行し、`papers`行の`s2_fetched_at`と`citations`行が入っていることを確認する:
   ```sql
   select arxiv_id, s2_fetched_at, recommendations_fetched_at from papers order by metadata_fetched_at desc limit 5;
   select * from citations order by fetched_at desc limit 10;
   ```
4. ページをリロードして同じ論文の「引用関係を見る」を再度開く。今度はサーバーのログ（`console.error`は出ない）・レスポンス速度から、Semantic Scholarへの実アクセスなしにDBから返っていることを確認する（Semantic Scholar側のアクセスログや、意図的に`SEMANTIC_SCHOLAR_API_KEY`を外した状態で429が出ないことでも間接的に確認できる）。
5. 「類似論文を見る」でも同様に確認する。
6. （任意）`citations`テーブルの`fetched_at`を手動で8日以上前に更新し、再度開くとSemantic Scholarへ再アクセスしてTTL切れが機能することを確認する。

### 既知の制約: citationsテーブルは正規化された辺集合ではない（Phase 3向けメモ）

`citations`テーブルは実装上「(問い合わせた論文, 方向)をキーにしたAPIレスポンスのキャッシュ」であり、グラフの正規化された辺集合ではない。`citingArxivId`は`direction`に関わらず常に「問い合わせた論文」を指すため、`direction='citation'`の行では実際の引用関係（誰が誰を引用しているか）は列名と逆になる。この制約により、多段の引用グラフ探索（例: 再帰CTEでのN-hop探索）は今の形のままでは成立しない。本気でグラフとして扱うなら、少なくとも以下2点の設計変更が必要になる:

1. **重複する辺の非正規化**: 論文Aを問い合わせてYがAを引用していれば`(A, 'citation', Y)`、後でYを問い合わせて参照にAが含まれれば`(Y, 'reference', A)`が別レコードとして入る。どちらも辺Y→Aを表す同じ事実だが重複する。正規化するには`direction`で向きを揃えてから重複排除する必要がある。
2. **辺の両端が異なるID体系**: `citingArxivId`は常にarXiv ID（`papers.arxivId`への外部キー）だが、`citedPaperId`は常にSemantic ScholarのpaperIdで、単純に変換できない（arXivに載っていない論文はarXiv IDを持たないため）。ただし`citations`テーブルには`citedArxivId`（nullable）も既に列として存在する（`papers`側にも`s2PaperId`がある）ため、「両端のID体系が違って繋げない」は言い過ぎ。正確には**`citedArxivId IS NOT NULL`の辺は今日でもarXiv ID空間で正規化できる**。正規化できないのはarXivに載っていない相手（会議録など）の辺だけで、そこだけ内部サロゲートキー（例: `nodes`テーブルを新設し、`arxiv_id`・`s2_paper_id`を両方nullableな外部識別子カラムとして持たせる）が要る。

現状の設計は「1論文の引用関係キャッシュ」という実際の用途には十分だが、上記はPhase 3で履歴グラフなどグラフそのものを扱う機能を作る際に最初に解決すべき制約として書き残しておく。

### Phase 2 設計メモ（着手前の下調べ、未実装）

pgvectorを導入する前に検討した内容を、実装前のメモとして残す。

**埋め込みは`papers`に列を足さず、別テーブルにする**:

```sql
CREATE TABLE paper_embeddings (
  arxiv_id   text NOT NULL REFERENCES papers(arxiv_id) ON DELETE CASCADE,
  model      text NOT NULL,              -- 'specter_v2'
  embedding  halfvec(768) NOT NULL,      -- 次元は初回レスポンスで要確認
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (arxiv_id, model)
);

CREATE INDEX ON paper_embeddings USING hnsw (embedding halfvec_cosine_ops)
  WHERE model = 'specter_v2';
```

理由:
- **`model`列が要る**: SPECTER2以外のモデルの埋め込みも将来的に持ちたくなる可能性があり、`papers`の1列では表現できない
- **ライフサイクルが違う**: 引用数と違って埋め込みは陳腐化しないためTTLが不要。`papers`の`*_fetched_at`群とは性質が別
- **部分インデックス**: 複数モデルを1つのHNSWインデックスに混ぜると`WHERE model=...`が後段フィルタになり再現率が落ちるため、モデルごとに部分インデックスを張る

**全文検索は`papers`に生成列を足すのが楽**（同期処理が不要）:

```sql
ALTER TABLE papers ADD COLUMN search_tsv tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title,'') || ' ' || coalesce(summary,''))
  ) STORED;
CREATE INDEX ON papers USING gin (search_tsv);
```

**本当の障害はスキーマではなくコーパスサイズ**: `papers`には「実際に開いたことがある論文」しか入っておらず、数十〜数百件程度。この規模ではRRF（Reciprocal Rank Fusion）の効果は測定できない。対策として、`citations`/`recommendations`が既に持っている`cited_title`/`cited_paper_id`/`cited_arxiv_id`/日付/被引用数を`papers`にスタブ行として昇格させ、S2のbatchエンドポイント（`POST /paper/batch`、1回最大500件、`fields=paperId,abstract,embedding.specter_v2`）でabstractと埋め込みを一括取得すれば、数千件規模のコーパスを少ないリクエスト数で作れる。

ただしここでも上記のID体系の非対称性が効いてくる。`papers`の主キーは`arxiv_id`のため、**`cited_arxiv_id`がNULLの論文（=arXivに載っていない論文）はスタブ化できない**。サロゲートキーへの移行はPhase 3だけでなく、Phase 2のコーパス構築の時点で既に制約として顔を出す。当面は「arXiv論文のみを検索対象にする」という割り切りが妥当。

### 既知の制約: 著者名の名寄せ（`authors.name` UNIQUE）

`authors.name`にUNIQUE制約を張っているが、これは**同姓同名の別人を1人に潰し、同一人物の表記ゆれ（`J. Smith`と`John Smith`）を別人として分ける**、著者名寄せの典型的な落とし穴を抱えている。著者ページのような機能を作ると、誤った論文が混ざる可能性がある。Semantic Scholarは`authorId`を返すため、正攻法は`s2_author_id`列を持ち、同一性の基準を名前ではなくそちらに移すこと。今のところ著者データはDBにupsertするだけで参照する機能がないため実害はないが、著者関連の機能を作る前に直すべき既知の課題として残しておく。

## 開発の進め方

- 機能を1つ実装・変更するごとにgitコミットする。コミットメッセージは「何を・なぜ変えたか」がわかるように書く。
- 設計や仕様に大きな変更があった場合は、このREADMEも合わせて更新する。

## 変更履歴（時系列）

### 2026-07-09: プロジェクト作成
`create-next-app`でNext.js（App Router） + TypeScript + Tailwind CSSの雛形を作成。まずは検索・表示ができる最低限のところから始める方針とした。

### 2026-07-09: README作成（設計意図の明文化）
コードだけでなく「なぜその構成にしたか」を残すため、目的・技術スタック・設計方針をREADMEに記載。以後、設計判断はここに残していく運用にした。

### 2026-07-09: 検索機能の最小実装
- arXiv APIはXML(Atom)を返しCORSの制約もあるため、**サーバー側（Route Handler）で取得・パースしてJSONで返す**設計にした（クライアントから直接arXivを叩かない）。
- XMLパースは軽量な`fast-xml-parser`を採用。
- `app/page.tsx`はフォーム入力・ローディング・エラー状態を扱うためClient Component（`"use client"`）にした。
- この時点ではキーワードは1つの入力欄にそのまま渡すだけの実装（`all:<キーワード>`）。

### 2026-07-09: 複数キーワードのAND/OR検索・ソート機能を追加
- 課題: 1つの入力欄にスペース区切りで複数単語を書かせる方式だと、arXiv APIのクエリ構文（`AND`/`OR`/`ANDNOT`を明示する必要がある）と食い違い、意図通りに絞り込めなかった。
- 対応: キーワードごとに入力欄を分けて追加できるようにし（`term`パラメータを複数送信）、それらを`AND`/`OR`いずれか一種類の演算子で結合する設計に変更。
- 並び順（関連度・投稿日・更新日）と昇順/降順をUIから選べるようにし、`sortBy`/`sortOrder`としてAPIに渡すようにした（従来は関連度・降順に固定していた）。

### 2026-07-09: 引用関係（先行研究／後続研究）の表示機能を追加
- 動機: 類似論文をおすすめする機能の一歩目として、まず「引用構造から研究の前後関係を見えるようにしたい」という要望を受けた。
- arXiv APIには引用データがないため、Semantic Scholar APIを新たに利用。arXiv IDを渡すと、その論文が引用している論文（references）とその論文を引用している論文（citations）を取得できる。
- スコープは1段階の引用関係のみとした（多段階の引用グラフをたどると呼び出し回数・複雑さが跳ね上がるため）。取得した一覧は公開日の昇順で並べ、「古い方＝先行研究」が視覚的にわかるようにした。
- UI側は各論文カードに「引用関係を見る」ボタンを追加し、クリックで開閉・初回クリック時のみAPIを呼ぶ形にした。カード自体のロジックが増えたため、`app/components/PaperCard.tsx`として切り出した。

### 2026-07-09: 類似論文のおすすめ機能を追加、Semantic Scholarのレート制限対策
- Semantic Scholar Recommendations APIを使い、「引用関係」とは別に「類似論文」ボタンを論文カードに追加。こちらは引用の有無ではなく、Semantic Scholar側のモデルが類似度で算出した論文を返す。
- 課題: 引用関係・類似論文をいくつも開閉して動作確認しているだけで、無認証のSemantic Scholar APIのレート制限（429 Too Many Requests）にすぐ達してしまった。
- 対応: `app/api/semantic-scholar-cache.ts`にURLをキーにした簡易メモリキャッシュ（TTL 30分）を追加し、citations・recommendations両方のRoute Handlerで共有。同じ論文について短時間に何度も開閉しても実際のAPI呼び出しは1回で済むようにした。

### 2026-07-09: Semantic Scholar APIキー対応・429時の簡易リトライ
- キャッシュだけでは、まだ見ていない新しい論文を次々開くと結局すぐ429になる問題が残っていた（無認証APIのレート制限はこのアプリ単体の呼び出し回数ではなく、キー未登録の利用者全体で共有されているため）。
- 根本対策として、環境変数`SEMANTIC_SCHOLAR_API_KEY`が設定されていればリクエストヘッダ`x-api-key`に載せて送るようにした（`app/api/semantic-scholar-cache.ts`）。無料でキーを取得すれば専用の割り当てになりレート制限が緩和される。
- 補助的な対策として、429が返ってきた場合は1.5秒待って1回だけ再試行するようにした（瞬間的な混雑だけなら救済できる）。
- `.env.local.example`を追加し、READMEにキーの取得・設定手順を記載。

### 2026-07-09: arXiv APIのレート制限対策
- 課題: arXiv APIも短時間に何度も検索すると制限に当たるようになった。arXivの利用規約（1リクエスト3秒間隔、User-Agentで身元を明示）に沿っていなかったのが原因。
- 対応: `app/api/arxiv-client.ts`を新設し、以下をSemantic Scholarとは別に実装。
  - リクエストを直列化するキューを持ち、前回のリクエストから3秒経っていなければ待ってから送る（`search`のRoute Handlerから直接`fetch`していたのをこのクライアント経由に変更）。
  - 検索結果をクエリURL単位でメモリキャッシュ（TTL 10分）。同じ検索条件を繰り返してもAPIは叩かない。
  - `User-Agent`ヘッダーにアプリ名を含めて送信するようにした（arXiv側からアクセス元を識別できるように）。

### 2026-07-09: 引用関係・類似論文を被引用数上位N件に絞る機能を追加
- 課題: 1つの論文について引用/被引用が数十件以上返ってくることがあり、そのまま全部表示すると読みづらい。
- 対応: 「多く引用されている論文＝重要度が高い可能性が高い」という単純なルールを採用し、Semantic Scholar APIから`citationCount`（被引用数）も取得した上で、被引用数が多い順に上位N件だけを選んでから公開日の昇順で表示するようにした（`app/api/citations/route.ts`の`selectMostCitedSortedByDate`）。
- 表示件数（5/10/20/50）はUIのセレクトボックスから選べるようにし、citations・recommendations両方のRoute Handlerと画面側で使う許容値の定義を`app/api/related-papers-limit.ts`に集約した。
- 各論文の横に被引用数も表示し、なぜその論文が選ばれたのかがわかるようにした。

### 2026-07-09: 引用関係・類似論文の並び替え条件（新しい順／古い順／類似度）を追加
- 動機: 被引用数だけでなく、新しさ・古さ・類似度でも選べるようにしたいという要望を受けた。
- 引用関係（citations）には「新しい順」「古い順」を追加した（被引用数順がデフォルト）。「類似度」はcitations側のデータには存在しない指標のため選択肢に含めず、選ばれた場合は被引用数順にフォールバックする。
- 類似論文（recommendations）は元々Semantic Scholarのモデルが類似度順に返してくるため、「類似度順」をデフォルトの選択肢として追加し、それに加えて被引用数順・新しい順・古い順も選べるようにした。ただし後者3つは、すでに取得済みの類似度上位`limit`件を並べ替えているだけで、類似度以外の基準で候補全体から選び直しているわけではない（Semantic Scholar側にそのような検索方法がないため）。
- 選択肢や表示ラベルの定義を`app/api/related-papers-sort.ts`に集約し、`app/api/citations/route.ts`・`app/api/recommendations/route.ts`・`app/components/PaperCard.tsx`から共有。

### 2026-07-11: Vercelへデプロイ
- ローカルの`npm run dev`でしか動かせない状態だったのを、Vercel（Next.jsを作っている会社自身のホスティングサービス）で公開した。`vercel --prod`でビルド〜公開まで自動化される。
- 注意点: `app/api/arxiv-client.ts`・`app/api/semantic-scholar-cache.ts`のキャッシュ／レート制限キューはサーバーのメモリ上に持つ簡易実装。Vercelのようなサーバーレス環境ではリクエストごとに別インスタンスが使われることがあり、ローカルほど確実には効かない可能性がある。今のところ動作に支障は出ていないため、様子を見ながら必要なら外部ストレージ（Redisなど）への移行を検討する。

### 2026-07-11: 関係マップ（可視化）を追加、recommendationsの取得を効率化
- 動機: 引用関係・類似論文をリストで見るだけでなく、選んだ論文を中心にした関係性を図として見たいという要望を受けた。
- `app/components/RelationMap.tsx`を新設し、素のSVGで放射状のネットワーク図（選んだ論文が中心、周囲に引用している論文／引用されている論文／類似論文）を描画するようにした。専用ライブラリ（react-force-graphなど）は導入せず、星型トポロジーなので力学シミュレーションは不要と判断した。色は`dataviz` skillの検証済みパレットから3色選び、`app/globals.css`にCSS変数として定義（ライト/ダークモード対応・カラーバリア検証済み）。
- 課題: 「なるべく多くの情報を取得しつつ、一度取得した情報は覚えておいて外部APIへの接続を減らしたい」という要望があった。調べると`app/api/recommendations/route.ts`は表示件数（`limit`）をそのままSemantic Scholarへのリクエストに使っており、UIで件数を変えるたびに別クエリとして扱われてキャッシュが効いていなかった（citationsの方は元々全件取得してからローカルで絞り込む設計だったため、この問題はなかった）。
- 対応: recommendationsも`limit`に関わらず常に上限（50件）を1回だけ上流から取得してキャッシュし、実際の表示件数はその後ローカルで切り詰めるように変更。加えて`PaperCard.tsx`の`useExpandableFetch`に`ensureLoaded`を追加し、引用関係・類似論文・関係マップの間で同じ(論文, 件数, 並び順)の組み合わせなら画面側でも取得済みデータを使い回すようにした。関係マップを開くときも、既に引用関係／類似論文セクションを開いていればそのデータをそのまま使う。

### 2026-07-11: 関係マップを放射状レイアウトから時系列レイアウトに変更
- 課題: 最初のバージョンは3カテゴリを円周上に120度ずつ均等配置していただけで、各カテゴリ内の並び順（＝角度）に特に意味がなく、見た目は賑やかだが情報としては読み取りにくかった。
- 気づき: 「引用している論文（references）は必ず選んだ論文より古い」「引用されている論文（citations）は必ず選んだ論文より新しい」という関係が発表日から自明に成り立つため、時系列を軸にすると意味のある配置になる。
- 対応: 縦軸を発表時期（上が古い・下が新しい）、横方向を3レーン（先行研究／類似論文／後続研究）にしたタイムライン形式に変更。選んだ論文自身の発表時期には横方向の点線を引き、関連論文がその前後どちらに位置するか一目でわかるようにした。日付が取得できない論文は軸の下に「日付不明」として別枠でまとめている。同じレーン内でノードが重なる場合は、時系列の順序を保ったまま間隔を空けるよう補正している（`app/components/RelationMap.tsx`の`deoverlapY`）。

### 2026-07-11: 時期の空白を圧縮、ホバーのツールチップ改善、クリックでのサイト内検索
- 課題1: 実際の日付をそのまま線形に縦軸へマッピングしていたため、論文が集中している時期は重なって見づらく、逆に論文が存在しない期間は無駄な空白になっていた。
- 対応1: 縦位置の計算を「実際の日付の連続値」から「論文が実在する日付だけを集めて重複排除し、順位（何番目に古いか）で均等配置する」方式に変更した。これにより存在しない期間はスペースを消費せず、密集していた時期は逆に間隔が広がる。同じ日付の論文はレーンをまたいで同じ高さに揃うため、時期の近さも読み取れる。
- 課題2: ノードにマウスを乗せた際、ブラウザ標準の`<title>`ツールチップ（表示が遅く見た目も調整できない）に頼っていた。
- 対応2: `<title>`をやめ、カーソル位置に追従する独自のツールチップ（タイトル・発表日・被引用数を表示するカード）を実装した。
- 課題3: マップ上のノードをクリックすると常にarXivの外部ページに飛ぶだけで、このサイトの中でその論文を深掘りする手段がなかった。
- 対応3: 円をクリックするとこのサイト自身の検索にその論文タイトルを投げて結果を表示する（`page.tsx`の`searchForPaper`）ようにし、arXivへの外部リンクは論文名のテキスト部分をクリックした場合に限定した。これによりマップ上から新しい論文を起点に探索を続けられる。

### 2026-07-11: 429対策の強化とレート制限時の専用UI
- 課題: キャッシュ・APIキー対応・1回のリトライを実装済みだったが、それでも頻繁にSemantic Scholarの429エラーに遭遇するようになった。エラーが起きたときの画面表示も素っ気ない赤文字だけだった。
- 追加のレート制限対策は`claude-fable-5`モデルにブレインストーミングを依頼し、費用対効果の高そうな案を採用した（`app/api/semantic-scholar-cache.ts`）。
  - **in-flightリクエストの一本化**: 同じURLへの同時リクエストは1本のPromiseを共有し、外部APIへの二重発火を防ぐ。
  - **上流への直列リクエスト（最短1.1秒間隔）**: arXiv用のクライアントと同じ考え方で、Semantic Scholarへの実リクエストにも直列キューを導入。
  - **キャッシュTTLを30分→24時間に延長**: citation/referenceデータは数日単位でしか変わらないため。
  - **429時のstale-on-error**: 新規取得が失敗しても、期限切れの古いキャッシュがあればそれを返してエラーを隠す（5分間は再試行を控える）。
  - **Next.jsのData Cache（`next: { revalidate }`）を併用**: Vercelのサーバーレス環境では自前のメモリキャッシュがインスタンスをまたいで保持されない可能性があるため、Next.js自体のキャッシュ機構でも補完する。
  - 見送った案: Redis等の外部キャッシュストア（個人プロジェクトの規模には過剰）、レート制限用レスポンスヘッダーの解析（Semantic Scholarが安定して返してくれるとは限らない）。
- UI側の対応: `PaperCard.tsx`のフックにHTTPステータスコードと直前のリクエストパラメータを保持させ、429のときだけ通常のエラー文言ではなく、状況の説明・APIキー設定への案内・「再試行する」ボタン付きの専用バナー（`RateLimitNotice`）を表示するようにした。

### 2026-07-11: 年間被引用数ソートの追加、関係マップのはみ出しバグ修正
- ユーザーからの技術的な改善提案5件をレビューし、費用対効果の高い2件を採用した（残りは既に対応済み・見送りと判断し理由を回答済み）。
- **年間被引用数（citationsPerYear）ソートを追加**: `citationCount`のみでソートすると古い論文が有利になりやすいという、以前から自覚していたバイアスへの対策。`citationCount / 経過年数`（経過年数は最低1年）で並べる選択肢を`app/api/related-papers-sort.ts`の`citationsPerYearScore`として実装し、citations・recommendations両方のRoute HandlerとUIのセレクトボックスに追加した。公開日が不明な論文はスコア0として最下位に回る。
- **関係マップのSVGはみ出しバグを修正**: 同じ日付（同じランク）に多数の論文が集中すると、`deoverlapY`による押し出しが当初の高さの見積もり（`maxLaneCount`ベース）を超え、ノードがキャンバス外に見切れる可能性があった。`deoverlapY`適用後の実際のノードのY座標の最大値を走査し、それに応じて`viewBox`の高さを動的に決定するよう修正した（`app/components/RelationMap.tsx`）。
- **モバイルでの視認性対応**: SVGが画面幅に合わせて縮小され文字が読めなくなる問題に対し、SVGを実サイズ（`width`/`height`固定）で描画し、親要素に`overflow-x-auto`を指定して横スクロールで閲覧できるようにした。

### 2026-07-11: 関係マップの配置ロジックを刷新（基準線越え防止・グループ化によるコンパクト化）
- 課題1: 前回のはみ出し修正は「高さの見積もり」の問題は直したが、根本の配置アルゴリズム（`deoverlapY`が単純に下方向へ押し出すだけ）自体は変えていなかった。そのため先行研究が密集すると基準線（選んだ論文の発表時期）を越えて後続研究側に食い込んだり、データソースの日付の食い違いにより後続研究が基準線より上に表示されたりすることがあった。
- 課題2: 表示件数を増やすと、1レーン＝1列に積み上げる設計のため縦にどんどん伸びてしまい、見た目も操作性も悪化していた。
- 対応: 配置ロジックを作り直した（`app/components/RelationMap.tsx`）。
  - 近い時期の論文は`clusterByProximity`でグループにまとめ、`layoutClusters`でグループ内を横に並べる（最大4列、超えたら下の行へ）。縦一列ではなくコンパクトな塊として表示されるため、件数が増えても縦の伸びを抑えられる。
  - 先行研究（reference）は基準線に一番近いグループから**上方向**に積み上げ、後続研究（citation）は基準線に一番近いグループから**下方向**に積み上げるようにした。境界に近い側から積むことで、密集していても基準線を越えられない設計にした。データの日付が実際には基準日より前後逆転していても、この配置ロジックによって正しい側に強制されるようにした。
  - 密集したグループ（2件以上）は文字ラベルを省略し、ホバー時のツールチップでのみ詳細を表示するようにした（ラベル同士の重なりを防ぎ、よりコンパクトに）。単独の論文（グループサイズ1）はこれまで通りラベルを表示する。
  - 簡易テストで、基準線越えが実際に起きないこと（先行研究40件を密集させても基準線を越えない）と、コンパクト化の効果（縦一列なら800pxかかる分量が約200pxに収まる）を確認した。

### 2026-07-11: 実際の利用者フィードバックへの対応（メタデータ・オリジンチェック・モバイル・ページネーション）
- 公開URLを実際に開いて確認したユーザーから、コア機能や設計判断は評価しつつ、公開物としての細部にいくつか荒さが残っているという指摘を受けた。
- **ページタイトル・メタディスクリプションを修正**: `create-next-app`のデフォルト（「Create Next App」）のまま放置されていた。`app/layout.tsx`の`metadata`を実際のアプリ内容に書き換え、`html lang`も`en`から`ja`に修正した。
- **APIルートに簡易オリジンチェックを追加**: `/api/search`・`/api/citations`・`/api/recommendations`が誰でも直接叩ける状態で、他サイトから大量アクセスされるとarXivやSemantic Scholarへのリクエスト枠・APIキー割り当てを消費されうる、という指摘への対応。`app/api/require-same-origin.ts`でOriginヘッダーを確認し、自ドメイン以外からのブラウザ経由リクエストを403で拒否するようにした。
- **関係マップのモバイル対応**: ノードの詳細がホバー依存で、密集グループはラベルも省略しているため、タッチ操作では情報を確認する手段がなかった。デスクトップでは変わらず「ホバーで詳細表示→クリックで検索」のまま、タッチデバイスでは「1回目のタップで詳細を固定表示→同じノードをもう一度タップで検索」という2段階の操作に対応させた。背景をタップすると固定表示を解除する。
- **検索のページネーションを追加**: これまで検索結果は常に先頭20件のみで打ち切られていた。arXiv APIの`start`パラメータとAtomフィードの`opensearch:totalResults`を利用し、「もっと読み込む」ボタンで次の20件を追加取得できるようにした（`app/api/search/route.ts`、`app/page.tsx`）。

### 2026-07-29: Postgres（Neon）DBキャッシュ層を追加（Phase 1）

- 動機: arXiv/Semantic Scholar向けのメモリキャッシュ（`arxiv-client.ts`・`semantic-scholar-cache.ts`）はサーバーレスインスタンスに紐づき、Vercelのコールドスタートで実質リセットされてしまう。ハイブリッド検索（Phase 2、pgvector/RRF）を見据えて、まずインスタンスをまたいで永続化できるキャッシュ層としてPostgresを導入した。
- **DB/ORMの選定**: Vercelのサーバーレス関数は素のTCPコネクションプールを保持できないため、コネクションプーラーではなくHTTP fetchベースのドライバが使える[Neon](https://neon.tech)を選定（`@neondatabase/serverless`の`neon-http`ドライバ）。ORMはPrisma・素のSQLと比較し、Phase 2で必須になるpgvector/halfvec列や生SQLでのRRFクエリと相性がよく、かつ差分マイグレーションSQLをそのまま出力できる[Drizzle](https://orm.drizzle.team)を採用した。
- **スキーマ**: `papers`/`authors`/`paper_authors`/`citations`/`recommendations`の5テーブルを`app/lib/db/schema.ts`に定義し、`npm run db:generate`で`drizzle/0000_flawless_phalanx.sql`を生成した。`citations`は「引用している(reference)/されている(citation)」を1テーブルの`direction`列で表現し、相手側の識別にはarXiv IDではなくSemantic Scholarの`paperId`（`fields`未指定でも常に返る値）を使うことで、arXiv IDを持たない引用相手も一意に扱えるようにした。
- **TTLベースの再取得**: 引用関係・類似論文はいずれもTTL 7日（`app/lib/db/queries.ts`の`CITATIONS_TTL_MS`/`RECOMMENDATIONS_TTL_MS`）とし、TTL内なら`GET /api/citations`・`GET /api/recommendations`はSemantic Scholarに一切アクセスせずDBから返す。arXiv側のメタデータは検索のたびに`upsertSearchResults`で上書きするため、明示的なTTLを設けていない。
- **429の指数バックオフ**: これまで「429が来たら1.5秒待って1回だけ再試行」だった`semantic-scholar-cache.ts`のリトライを、`Retry-After`ヘッダー優先・指数バックオフ＋ジッターで最大2回まで自動リトライするように強化した。
- **後方互換性を優先した設計**: `DATABASE_URL`が未設定、またはDB接続自体がエラーになった場合は、各Route Handlerが`catch`でDBキャッシュを無効化し、Phase 1以前と全く同じ挙動（外部APIを直接叩く）にフォールバックする。個人開発でDBをまだ用意していない場合でもアプリは変わらず動く。
- 見送った案: Supabase（Neonと同等の選択肢だが、pooler接続がTCPベースであるため、HTTPドライバの制約により明確に有利なNeonを優先）、Prisma（pgvector/halfvec列がネイティブサポートされず、Phase 2の主要機能で生SQL頼りになるため）。
- 未着手（Phase 2で対応予定）: pgvector/halfvec列の追加、SPECTER2埋め込み（S2 APIの`fields=embedding.specter_v2`）の取得・保存、全文検索×ベクトル近傍検索のReciprocal Rank Fusion、「この論文に似た論文」UI。

### 2026-07-30: arXivの429対策（デプロイ環境での失敗調査）

- 課題: デプロイ済みサイトで検索時に「arXiv APIへのリクエストに失敗しました」が頻発するという報告を受けて調査した。arXivに直接アクセスして再現したところ429（Rate exceeded）が原因だった。Vercelのサーバーレス関数は他プロジェクトと共有のアウトバウンドIPを使うため、自分のリクエスト頻度が守られていても、同じIPからの合算アクセスでarXiv側の制限に達しうる。加えて`arxiv-client.ts`のスロットル・キャッシュはサーバーレスインスタンス単位でしか効かず、複数インスタンスが並行して立つと「3秒間隔」が合算では守られない可能性があることも分かった。
- 対応: `app/api/arxiv-client.ts`に、Semantic Scholar側と同じ考え方の429リトライを追加した。`Retry-After`ヘッダー優先・指数バックオフ＋ジッターで1回だけ再試行し、失敗時は実際のステータスコードをサーバーログに残すようにした（従来は成功/失敗の二値しか分からず、429か他の障害か区別できなかった）。
- 見送った/未解決: 共有アウトバウンドIPの問題自体はVercel Hobbyプランのままでは根本解決できない（固定IP/専用エグレスはPro以上の追加機能が必要）。インスタンスをまたぐスロットル漏れも、arXiv検索結果を今回のPostgresキャッシュ層でクエリ単位に永続化すれば緩和できるが、今回はスコープ外として見送った。

### 2026-12-30: 読書ノート機能（`/notes`）を追加
- 動機: 検索・引用関係・関係マップで「論文を見つける」ところまではできるようになったが、読んだ内容を残して論文同士のつながりを整理する場所がなかった。研究で実際に使う流れ（見つける→読む→整理する→関連研究として書く）の「整理する」部分を埋める。
- **前準備のリファクタリング**（挙動は変えない）: `/api/citations`内にあったS2の引用関係取得を`app/api/s2-citations.ts`へ、`/api/search`内にあったAtomフィードのパースを`app/api/arxiv-parse.ts`へ切り出し、新しいRoute Handlerから同じキャッシュ経路を使えるようにした。
- **APIの追加**: `/api/paper`（ID/URL指定のメタデータ取得）、`/api/paper-links`（引用先/引用元のarXiv IDを全件）。
- **ノート画面**: 定型6項目のノート、状況・タグ・手動リンク、一覧/関係グラフ、JSONの書き出し/読み込み。検索結果カードに「ノートに追加」/「ノートを開く」ボタン、トップページに読書ノートへのリンクを追加。
- **保存先の判断**: Neonに保存する案もあったが、認証なしの公開デプロイでは他人のノートを書き換えられてしまうため、localStorage＋JSONの書き出し/読み込みにした（詳細は「読書ノート機能の設計」）。
- **実際の画面で見つけて直した点**: 最初の実装では力学レイアウトの各ステップでノードを枠内に押し込んでいたため、ノードが枠の端に溜まり、辺がラベルの上を横切っていた。シミュレーション後にまとめて枠に収める方式に変え、ラベルに背景色の縁取りを付けた。
- テスト: `parseArxivInput`、ノートの検証・統合・手動リンク・検索、辺の計算（両側からの判定・重複排除）、レイアウト（枠内に収まる・決定的・つながったノードが近い）をVitestで追加。
- 見送った案: グラフ描画ライブラリ（react-force-graph等。関係マップと同じ理由でSVG自前実装）、LLMによる要約の自動記入（外部APIの追加と、「読んで自分で書く」ことの価値を損なうため。今後の検討事項）。

### 2026-12-30: 読書ノートをDOI・手入力の論文に対応（v2）
- 動機: 共感覚研究の論文リストを読書ノートに入れようとしたところ、arXiv版があるのは1本だけで、残りは学術誌・国内学会の論文だった。arXiv専用のままでは研究分野によってはほとんど使えないことが、実際の利用で分かった。
- **DOIで追加**: Crossref REST APIから書誌（タイトル・著者・発表日・掲載誌・abstract）を取得。`/api/paper`は`q`でarXiv/DOIのどちらでも受け付ける。
- **手入力で追加**: DOIの無い論文向けに、タイトル・著者・発表年・掲載誌・URLを入れるフォームを追加。ノート画面から書誌情報を後で直すこともできる。
- **DOIでの引用関係**: Semantic Scholarは`DOI:`でも引けるため、学術誌の論文同士・学術誌とarXivの論文の間でも引用の矢印が出る（例: Itoh et al. 2017 → Ward 2006）。
- **データ形式v2**: ノートのキーを`id`に一般化し、v1のデータは自動変換。インポート用JSONの形式をREADMEに明記（手で作ったJSONも`title`さえあれば読み込める）。
- **実際の画面で見つけて直した点**: ノート画面の一覧がまだ`arxivId`をキーにしていたため、DOI・手入力のノート（`arxivId`が`null`）がクリックしても選択できず、全部が選択中の枠で表示されていた。`select`が`null`も受け付ける型だったため型チェックでは検出できず、ブラウザでの動作確認で発見した。
- テスト: DOIの正規化・判別、Crossrefレスポンスの整形、S2識別子の抽出、v1からの変換、DOI/タイトルのみのインポート、DOIを介した辺の照合を追加。

### 2026-12-30: 実際の利用からの修正（重複・日付・ラベル）
- 共感覚研究の論文を実際に入れてもらったフィードバックへの対応。
- **arXiv版と出版版が別ノートになる**（例: Kawakita et al.が`2308.04381`と`10.1038/s41598-024-65604-1`で2件）: 追加時にSemantic Scholarからもう一方の識別子を取り、重複なら追加しないようにした。既存の重複には統合ボタンを出す。
- **URLの無い手入力論文が、空のリンクになっていた**: 見出しとして表示するよう修正。
- **年だけ入力しても「2023/1/1」と表示されていた**: 日付を分かっている精度で保存・表示するよう修正（旧データも年だけとして表示）。
- **グラフのラベルが重なって読めない**: 「Itoh 2017」形式の短いラベルに変更。
- 前回のデプロイ失敗（コミット漏れ）の反省から、コミット前に`git status`で未コミットの変更が残っていないことを確認してからビルド・pushする手順にした。

## Getting Started

開発サーバーの起動:

```bash
npm run dev
```

[http://localhost:3000](http://localhost:3000) をブラウザで開く。

### Semantic Scholar APIキーの設定（推奨）

無認証のSemantic Scholar APIはレート制限がかなり低く、他の利用者とも共有されているため、少し使うだけで「リクエスト上限に達しました」というエラーが出やすい。無料のAPIキーを取得すると専用の割り当てになり緩和される。

1. https://www.semanticscholar.org/product/api#api-key-form から無料申請
2. `.env.local.example`を`.env.local`にコピーし、発行されたキーを`SEMANTIC_SCHOLAR_API_KEY`に設定
3. 開発サーバーを再起動

キーがなくても動作はするが、citations/recommendationsで429エラーが出やすい。

### Postgres（Neon）DBキャッシュ層のセットアップ（任意）

セットアップ手順・動作確認方法は「[データベースキャッシュ層（Phase 1）](#データベースキャッシュ層phase-1)」を参照。`DATABASE_URL`を設定しなくてもアプリは動く（DBキャッシュが無効化されるだけ）。

## Learn More

- [Next.js Documentation](https://nextjs.org/docs)
- [arXiv API User's Manual](https://info.arxiv.org/help/api/user-manual.html)
