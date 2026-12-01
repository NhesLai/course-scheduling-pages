# GitHub 試用與 Cloudflare 正式版

程式來源：`NhesLai/course-scheduling-pages`。
公開試用與問題回報：`NhesLai/course-scheduling-playground`。

## 固定發布順序

1. 修改原始碼、執行測試，先提交至原始 GitHub 儲存庫。
2. 在公開試用儲存庫的 Actions 執行 **Publish public trial**，填入這次完整 40 碼 source SHA。工作流程會讀取原始碼、安裝鎖定套件、執行測試，再發布 `APP_TARGET=public`。
3. 打開公開試用站確認功能。頁尾與 `release.json` 會標明實際測試的 source SHA；試用者以 GitHub Issues 回報問題。
4. 只有確認 GitHub 試用版後，才在乾淨且位於同一 SHA 的工作區執行：

   ```text
   npm run deploy:cloud -- <完整 source SHA>
   ```

發布程式會確認試用站版本與目前提交完全相同，再執行測試、正式版建置、D1 migration 與 Worker 發布。`main` 推送不會自動更新 Cloudflare 正式站。

## 環境分隔

- 原 GitHub Pages：保留既有個人本機資料。
- 公開 GitHub 試用站：虛構示範學校，獨立 IndexedDB 與分頁通知頻道，不讀取正式 D1。
- Cloudflare 正式站：Worker Static Assets、D1、單一管理者登入。專用登入金鑰由安全亂數產生，Worker 只保存 PBKDF2 加鹽雜湊；登入後使用有效 8 小時的簽章 Cookie（HttpOnly、Secure、SameSite=Strict），並限制每個來源 15 分鐘最多 10 次登入嘗試。
- 不需要啟用須綁卡及同意超額計費的 Zero Trust。若管理者已有 Access，可明確改用 `authMode: access`；程式仍保留 JWT 簽章、issuer、audience、到期時間與擁有者電子郵件驗證。
- 正式資料從「備份與還原」匯入；不可將學校備份放入公開儲存庫。

## 首次 Cloudflare 設定

1. 使用官方 Wrangler 登入自己的 Cloudflare 帳號，維持 Workers Free 方案。
2. 建立 `nhes-course-scheduling-production` D1 資料庫。
3. 在工作區建立被 Git 忽略的 `.cloudflare.local.json`：

   ```json
   {
     "accountId": "自己的 Cloudflare account ID",
     "databaseId": "D1 database UUID",
     "databaseName": "nhes-course-scheduling-production",
     "ownerEmail": "自己的允許登入信箱",
     "authMode": "password"
   }
   ```

4. 完成 GitHub 試用確認後執行 `npm run deploy:cloud -- <SHA>`。首次部署尚未設定金鑰時，API 拒絕所有資料讀寫。
5. 執行 `npm run cloud:auth`，安全產生金鑰、將雜湊與工作階段簽章密鑰寫入 Wrangler secrets。私人登入金鑰只輸出至被忽略的 `outputs/Cloudflare正式版登入金鑰.txt`，不顯示於終端或公開日誌。重跑會沿用同一環境的初始金鑰，不會默默輪替。
6. 在正式站按「管理者登入」，使用設定的信箱及專用金鑰。登入後再匯入正式課表備份，等待「已儲存到雲端」。

環境設定、私密金鑰及 OAuth 憑證均不寫入 GitHub。管理者應將私人登入金鑰保存在自己的密碼管理器；若需輪替，更新 `ADMIN_PASSWORD_HASH` 及 `SESSION_SECRET` 兩個 Worker secrets，既有工作階段會失效。

## 同步與復原

- 先立即儲存本機，停止編輯約 1.5 秒後同步雲端；頁面會分別顯示等待、同步中、完成與失敗。
- 課表內容依 SHA-256 去重儲存，各學年度、快照與版本分別引用內容，避免把整份多年備份塞進單一 D1 資料列。
- 離線編輯會保存在本機，恢復網路後重試；也可按「同步雲端」。
- 多裝置同時修改時使用版本條件寫入。較舊裝置收到衝突會停止同步並提示先備份，再重新載入，避免默默覆蓋另一台電腦的資料。
- 每個學年度保留 12 次復原紀錄與最多 40 個命名版本；D1 另保留最近 20 次工作區索引版本。未被引用且超過 15 分鐘的內容會定期在儲存時清理。
- 保留 JSON 下載／文字匯入與匯出，作為獨立備份及首次資料搬移用途。
