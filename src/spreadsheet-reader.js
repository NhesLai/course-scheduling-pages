const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 2000;
const headerKey = value => String(value ?? '').normalize('NFKC').replace(/[\s*＊]/g, '').replace(/[（(].*?[）)]/g, '').trim();
const aliases = {
  teachers: {
    code:['教師編號','編號'], name:['教師姓名','姓名','教師名稱'], role:['身分','身份','教師身分'],
    homeroomGrade:['導師年級','級任年級'], homeroomClass:['導師班級','級任班級','導師授課班級'],
    subjects:['任教科目','任課科目','科目'], homeroomSubjects:['導師授課科目','導師任教科目','級任授課科目'],
  },
  classes: {
    name:['班級名稱','班級','班名'], grade:['年級','國小年級'], homeroomCode:['導師編號','級任教師編號','導師教師編號'],
    homeroomName:['導師姓名','級任教師','導師','級任教師姓名'], homeroomSubjects:['導師授課科目','導師任教科目','級任授課科目','授課科目','科目'],
  },
};
function checkZip(bytes) {
  if (bytes.length < 22 || new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0,true) !== 0x04034b50) throw new Error('請選擇未加密的 .xlsx 或 CSV 檔案。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && view.getUint32(end,true) !== 0x06054b50) end--;
  if (end < Math.max(0, bytes.length - 65557)) throw new Error('Excel 檔案結構損壞。');
  const count=view.getUint16(end+10,true), offset=view.getUint32(end+16,true);
  if(count>256 || offset>=bytes.length)throw new Error('Excel 工作表或附件過多，請改用匯入範例。');
  let position=offset, expanded=0;
  for(let i=0;i<count;i++){
    if(position+46>bytes.length || view.getUint32(position,true)!==0x02014b50)throw new Error('Excel 檔案結構損壞。');
    expanded+=view.getUint32(position+24,true);
    if(expanded>32*1024*1024)throw new Error('Excel 解壓縮後資料過大，請移除無關的工作表或圖片。');
    position+=46+view.getUint16(position+28,true)+view.getUint16(position+30,true)+view.getUint16(position+32,true);
  }
}
export function parseImportTables(tables) {
  const result={teachers:[],classes:[]};
  for(const table of tables){
    const rows=table.rows;
    let found=null;
    for(let i=0;i<Math.min(rows.length,30);i++){
      const headers=rows[i].map(headerKey);
      const type=aliases.teachers.name.some(x=>headers.includes(x))?'teachers':aliases.classes.name.some(x=>headers.includes(x))&&aliases.classes.grade.some(x=>headers.includes(x))?'classes':null;
      if(!type)continue;
      const columns={};
      for(const [field,names]of Object.entries(aliases[type])){
        const indices=headers.flatMap((h,index)=>names.includes(h)?[index]:[]);
        if(indices.length>1)throw new Error(`${table.name} 第 ${i+1} 列：「${names[0]}」欄位重複。`);
        if(indices.length)columns[field]=indices[0];
      }
      found={type,columns,header:i};break;
    }
    if(!found)continue;
    const {type,columns,header}=found;
    for(let i=header+1;i<rows.length;i++){
      const values=Object.fromEntries(Object.entries(columns).map(([key,col])=>[key,String(rows[i][col]??'').trim()]));
      if(!Object.values(values).some(Boolean))continue;
      if(result[type].length>=MAX_ROWS)throw new Error('單次最多匯入 2,000 筆資料。');
      if(table.formulaRows?.has(i))throw new Error(`${table.name} 第 ${i+1} 列含公式，請先貼上為值再匯入。`);
      if(!values.name)throw new Error(`${table.name} 第 ${i+1} 列：請填寫${type==='teachers'?'教師姓名':'班級名稱'}。`);
      result[type].push({...values,source:`${table.name} 第 ${i+1} 列`});
    }
  }
  if(!result.teachers.length&&!result.classes.length)throw new Error('找不到教師或班級資料。請保留範例的欄位名稱，並至少填寫一筆資料。');
  return result;
}
export async function readImportFile(file) {
  if(!file || !/\.(xlsx|csv)$/i.test(file.name))throw new Error('請選擇 .xlsx 或 .csv 檔案。');
  if(file.size>MAX_BYTES)throw new Error('匯入檔案不可超過 10 MB。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(/\.xlsx$/i.test(file.name))checkZip(bytes);
  const XLSX=await import('./vendor/xlsx-0.20.3.mjs');
  let input=bytes, type='array';
  if(/\.csv$/i.test(file.name)){
    type='string';
    if(bytes[0]===0xff&&bytes[1]===0xfe)input=new TextDecoder('utf-16le').decode(bytes);
    else{try{input=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{input=new TextDecoder('big5').decode(bytes);}}
  }
  let book;
  try{book=XLSX.read(input,{type,raw:true,cellFormula:true,cellNF:true,cellText:true,sheetRows:MAX_ROWS+31});}
  catch{throw new Error('無法讀取這份檔案。請使用未加密的 Excel .xlsx，或另存為 CSV。');}
  if(book.SheetNames.length>20)throw new Error('最多可匯入 20 張工作表，請移除無關工作表。');
  const tables=[];
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name];
    if(!sheet['!ref'])continue;
    const range=XLSX.utils.decode_range(sheet['!ref']);
    const fullRange=XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
    if(fullRange.e.r>MAX_ROWS+30 || range.e.c>99)throw new Error(`${name} 的列數或欄位過多，請刪除表格以外的內容。`);
    const rows=[],formulaRows=new Set();
    for(let row=0;row<=range.e.r;row++){
      const values=[];
      for(let col=0;col<=range.e.c;col++){
        const cell=sheet[XLSX.utils.encode_cell({r:row,c:col})];
        if(cell?.f)formulaRows.add(row);
        values.push(cell?String(cell.w??cell.v??''):'');
      }
      rows.push(values);
    }
    tables.push({name,rows,formulaRows});
  }
  return parseImportTables(tables);
}
