# 開源來源與授權

本網站是為「單人使用、純瀏覽器、GitHub Pages」需求製作的排課版本。

原始專案：[begin0808/Course_Scheduling_System](https://github.com/begin0808/Course_Scheduling_System)，作者 begin0808，採 AGPL-3.0 授權。

本版本參考原專案的排課工作流程與班級／教師／場地互斥、不可排時段、連堂、鎖定課程等領域規則，重新實作瀏覽器介面、資料儲存與 JavaScript 啟發式搜尋。未包含原版的 Python OR-Tools 引擎、伺服器、資料庫、帳號系統及調代課功能，也不是原作者的官方發布版本。

本版本以 AGPL-3.0-only 提供，完整授權條款見 LICENSE。瀏覽器中實際執行的 JavaScript 原始碼直接隨網站提供，沒有壓縮或混淆。GitHub 儲存庫內保留原始碼與來源說明。

此版本目前支援國小一至六年級、學年度分開儲存、108 課綱科目分類及單雙週配課。全校共用一份節次表，每筆配課為一個班級、一位教師、一個科目及選用的互斥場地。跑班群組、協同教學、多學制不同節次表、軟約束加權與原版資料庫備份不在此版範圍。

教師與班級的 Excel／CSV 匯入使用 SheetJS Community Edition 0.20.3，採 Apache-2.0 授權。原始模組隨網站放在 `src/vendor/xlsx-0.20.3.mjs`，來源為 [SheetJS 官方發布](https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs)；完整授權見 `src/vendor/SHEETJS-LICENSE.txt`。
