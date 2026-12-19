'use strict';
const $=id=>document.getElementById(id);
let queryBlob=null,queryUrl=null,busy=false,recording=null,recordPending=false;
let lastSearch=null;
const FIRST_K=20, RETRY_K=40;
const NEURAL_MODES=['neural','neural_residual','neural_residual_diverse','neural_residual_rrf','neural_hard_negatives','neural_stage4','neural_stage5','neural_v7_stage4','neural_v7_stage4_rrf','neural_v7_finetuned'];
let retryHeaders=null;
const seconds=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
function message(text,error=false){$('message').textContent=text;$('message').className=error?'error':busy?'busy':'';}
function setBusy(value){busy=value;const locked=value||!!recording||recordPending;for(const id of ['search','selfTest','reindex','record','queryFile','songFile','searchMode','modelSelect','retrySearch','trimSilence','bandpass','noiseReduction','micNoiseSuppression','saveFeedback','correctSong','confirmWrong','speaker','feedbackSplit','feedbackNote'])$(id).disabled=locked; $('search').disabled=locked||!queryBlob;}
async function request(path,options={}){
  const response=await fetch(path,options);const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Không kết nối được demo');return data;
}
function clearRetry(){
  retryHeaders=null;
  $('retrySearch').hidden=true;
}
function selectQuery(blob,name,download=false){
  clearRetry();
  lastSearch=null;$('resultsSection').hidden=true;
  if(queryUrl)URL.revokeObjectURL(queryUrl);
  queryBlob=blob;queryUrl=URL.createObjectURL(blob);$('queryAudio').src=queryUrl;
  $('queryName').textContent=name;$('queryPreview').hidden=false;setBusy(busy);
  $('downloadRecording').hidden=!download;$('downloadRecording').href=queryUrl;
  $('downloadRecording').download='humming.wav';message('Audio đã sẵn sàng. Nhấn “Tìm trong thư viện”.');
}
function updateModeHint(){
  const hints={v8_sota:'Chế độ chuẩn V8: FAISS Stage-1 (K=200) + Multi-Tempo Diagonal Shingle L=(8,16) với Multi-Key TTA.',
    hybrid:'Kết hợp thứ hạng từ model và giai điệu trên toàn thư viện.',
    embedding:'Dùng Model AI để tìm các đoạn âm thanh có đặc trưng tương đồng.',
    melody:'Đối chiếu giai điệu với toàn thư viện, có căn chỉnh tông và tốc độ.',
    neural_v7_finetuned:'CNN fine-tuned trên v7: dùng epoch cuối để đối chứng, chưa phải checkpoint được validation chọn.',
    neural_v7_stage4_rrf:'Kết hợp thứ hạng v7 MaxMean và CNN Stage 4 với trọng số bằng nhau.',
    neural_v7_stage4:'Thử nghiệm: v7 MaxMean chọn ứng viên, CNN Stage 4 chưa fine-tune cho v7.',
    neural_stage5:'CNN Stage 5 dùng hai tầng đặc trưng của v6.2.',
    neural_stage4:'CNN Stage 4 dùng hai tầng v6.2 để chấm đoạn. Tìm với K = 20, có thể thử lại K = 40.',
    neural_hard_negatives:'CNN Hard Negatives dùng trọng số ở epoch cuối. Tìm với K = 20, có thể thử lại K = 40.',
    neural_residual_diverse:'CNN Residual xét tối đa 6 đoạn ít trùng nhau hơn trong mỗi bài.',
    neural_residual_rrf:'CNN chọn đoạn nghe thử. Thứ hạng bài kết hợp hạng v6.2 và hạng CNN.',
    neural_residual:'CNN Residual chấm Top 20. Bạn có thể tìm lại với K = 40.',
    neural:'CNN chấm các đoạn nhạc trong Top 20. Bạn có thể tìm lại với K = 40.',
    cascade:'Tìm với K = 20. Nếu chưa thấy bài đúng, bạn có thể tìm lại với K = 40.'};
  $('searchModeHint').textContent=hints[$('searchMode').value]||'';
}
function filterLibrary(){
  const normalize=text=>text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
  const term=normalize($('libraryFilter').value.trim());let visible=0;
  for(const item of $('librarySongs').children){item.hidden=!normalize(item.dataset.title).includes(term);if(!item.hidden)visible++;}
  $('libraryEmpty').hidden=visible>0;
  $('libraryEmpty').textContent=$('librarySongs').children.length?'Không có bài hát khớp với tên này.':'Thư viện chưa có bài hát. Thêm một bài để bắt đầu.';
}
function renderLibrary(songs){
  clearRetry();
  const vocalCount=songs.filter(song=>song.vocal_source).length;
  $('branchStatus').textContent=vocalCount===songs.length&&songs.length?'Nhánh giọng hát đã sẵn sàng cho toàn bộ thư viện.':`Đã chuẩn bị giọng hát: ${vocalCount}/${songs.length} bài. Nhánh vocal chưa tham gia xếp hạng; cần chuẩn bị vocal cho các bài còn thiếu. Giai điệu từ bản phối vẫn dùng được.`;
  $('songCount').textContent=`${songs.length} bài`;$('singleNotice').hidden=songs.length!==1;
  $('librarySongs').replaceChildren();
  for(const song of songs){
    const item=document.createElement('div');item.className='libraryItem';item.dataset.title=song.title;
    const icon=document.createElement('div');icon.className='trackIcon';icon.textContent='♫';
    const info=document.createElement('div');info.className='trackInfo';
    const title=document.createElement('strong');title.textContent=song.title;
    const meta=document.createElement('p');meta.textContent=`${seconds(song.duration)} · Bản tham chiếu`;
    const audio=document.createElement('audio');audio.controls=true;audio.preload='none';audio.src=`/audio/${song.song_id}`;
    info.append(title,meta,audio);item.append(icon,info);$('librarySongs').append(item);
  }
  filterLibrary();
}
function renderModel(data){
  $('modelSelect').replaceChildren();
  for(const model of data.models){const option=document.createElement('option');option.value=model.id;option.textContent=model.label;$('modelSelect').append(option);}
  $('modelSelect').value=data.model.checkpoint;
  for(const mode of NEURAL_MODES){
    $('searchMode').querySelector(`[value="${mode}"]`).disabled=!data.model[mode+'_available'];
    if($('searchMode').value===mode&&!data.model[mode+'_available'])$('searchMode').value='cascade';
  }
  const hardNegatives=$('searchMode').querySelector('[value="neural_hard_negatives"]');
  const epoch=data.model.neural_hard_negatives_epoch;
  hardNegatives.textContent=epoch?'CNN Hard Negatives · epoch '+epoch:'CNN Hard Negatives · epoch cuối';
  updateModeHint();
  $('modelStatus').textContent=`${data.model.label} · ${data.model.device.toUpperCase()} · Sẵn sàng`;
}
async function refresh(){const data=await request('/api/state');renderLibrary(data.songs);renderModel(data);if(data.model.search_mode)$('searchMode').value=data.model.search_mode;updateModeHint();}
$('modelSelect').addEventListener('change',async()=>{
  const selected=$('modelSelect').value;
  try{const data=await runJob('/api/model',{body:JSON.stringify({model:selected}),headers:{'Content-Type':'application/json'}},'Đang nạp model và tạo chỉ mục thư viện…');
    if(data){renderModel(data);renderLibrary(data.songs);lastSearch=null;$('resultsSection').hidden=true;message('Đã chuyển sang '+data.model.label+'.');}
  }catch{const data=await request('/api/state');renderModel(data);}
});

function renderResults(data){
  clearRetry();
  lastSearch=data.search_id?data:null;
  $('feedbackPanel').hidden=!lastSearch;
  $('processingPreview').hidden=!data.processed_audio_url;
  $('processingWarnings').textContent='';$('rankingDiagnostics').textContent='';
  if(data.query_processing){
    const p=data.query_processing;
    $('processedAudio').src=data.processed_audio_url;
    $('processingStats').textContent=`Nghe audio đã dùng để tìm: ${p.processed_seconds.toFixed(2)}s · cắt đầu ${p.trim_start_seconds.toFixed(2)}s, cuối ${p.trim_end_seconds.toFixed(2)}s`;
    $('processingWarnings').textContent=p.warnings.join(' ');
  }
  if(data.ranking_diagnostics){
    const d=data.ranking_diagnostics;
    $('rankingDiagnostics').textContent=`Chênh điểm hạng 1–2: ${d.top1_top2_margin===null?'chưa có đối chứng':d.top1_top2_margin.toFixed(5)} · Vocal embedding ${d.vocal_songs}/${data.library_size}${d.vocal_ranking_enabled?' đang cộng điểm':' chưa cộng điểm'}${d.pitch_coverage===null?'':` · Cao độ rõ ${(d.pitch_coverage*100).toFixed(0)}% frame`}. Chênh điểm chưa được hiệu chuẩn thành độ tin cậy.`;
    if(data.search_mode==='hybrid'&&!data.active_branches.includes('melody'))$('processingWarnings').textContent+=' Nhánh giai điệu không đủ bằng chứng cao độ để tham gia; hãy thử thu rõ và liên tục hơn.';
  }
  const cascade=data.search_mode==='cascade';
  const neural=NEURAL_MODES.includes(data.search_mode);
  const cnnLabel=data.search_mode==='neural_v7_finetuned'?'v7 + CNN fine-tuned':data.search_mode==='neural_v7_stage4_rrf'?'v7 + CNN Stage 4 RRF':data.search_mode==='neural_v7_stage4'?'v7 + CNN Stage 4 (thử nghiệm)':data.search_mode==='neural_stage5'?'CNN Stage 5':data.search_mode==='neural_stage4'?'CNN Stage 4':data.search_mode==='neural_hard_negatives'?'CNN Hard Negatives':data.search_mode==='neural'?'CNN':'CNN Residual';
  const neuralFusion=['neural_residual_rrf','neural_v7_stage4_rrf'].includes(data.search_mode);
  if(neural&&typeof data.cnn_reference_seconds==='number'){
    $('rankingDiagnostics').textContent+=` · Chuẩn bị đoạn: ${data.cnn_reference_seconds}s (${data.cnn_cache_misses} bài chưa có cache) · Chấm CNN: ${data.cnn_score_seconds}s`;
  }
  const melodyRanking=data.search_mode==='melody'||(cascade&&!data.rerank_fallback);
  if(cascade&&data.rerank_fallback)$('processingWarnings').textContent+=' Không đủ giai điệu có cao độ rõ để căn chỉnh; đang giữ thứ hạng Model AI trong danh sách đã chọn.';
  $('correctSong').replaceChildren(new Option('Chọn bài đúng…',''));
  for(const song of data.feedback_songs||[])$('correctSong').add(new Option(song.title,song.song_id));
  $('confirmWrong').checked=false;$('feedbackStatus').textContent='';
  const scorer=neuralFusion?'RRF':neural?cnnLabel:data.search_mode==='hybrid'?'Kết hợp':melodyRanking?'Giai điệu':data.embedding_scorer?.includes('global max')?'MaxMean + global':data.local_reduction==='bpwr'?'BPWR':'MaxMean';
  $('scoreName').textContent=scorer;
  $('resultsSection').hidden=false;$('results').replaceChildren();
  $('queryStats').textContent=`${data.query_seconds}s audio · ${data.query_chunks} đoạn · ${(data.latency.encode_seconds+data.latency.search_seconds).toFixed(2)}s xử lý`;
  $('resultKind').textContent=data.query_kind==='original_audio_pipeline_check'
    ?'Đây là kiểm tra pipeline bằng nhạc gốc, không phải kết quả nhận diện humming.'
    :data.single_song_notice?'Chỉ có một bài để so khớp. Hãy nghe đoạn gợi ý và thêm bài khác để đánh giá khả năng phân biệt.':neural?`${cnnLabel} đã chấm các đoạn nhạc trong ${data.shortlist_size}/${data.library_size} bài.${neuralFusion?' Thứ hạng kết hợp v6.2 và CNN.':''}`:cascade?`${data.model_label||'Model AI'} đã chọn ${data.shortlist_size}/${data.library_size} bài; DTW chỉ xét ${data.melody_candidates_scored} bài này. ${data.rerank_fallback?'Đang giữ thứ hạng model.':'Kết quả được xếp lại theo điểm giai điệu.'} Bài ngoài danh sách đã chọn không được xét tiếp.`:data.search_mode==='hybrid'?'Kết hợp giai điệu đã căn chỉnh và độ tương đồng của model.':data.search_mode==='melody'?'Các bài được xếp theo giai điệu đã căn chỉnh.':`Các bài được xếp theo điểm tương đồng ${scorer}.`;
  const coarse=data.coarse_top20||[];
  $('coarseResults').hidden=!coarse.length;
  $('coarseResults').open=false;
  $('coarseList').replaceChildren();
  for(const candidate of coarse){
    const item=document.createElement('li');
    item.value=candidate.first_stage_rank;
    item.textContent=`${candidate.title} · ${candidate.embedding_score.toFixed(4)}`;
    $('coarseList').append(item);
  }
  const displayed=data.top20_results||data.results;
  const toggle=$('toggleTop20');
  toggle.hidden=displayed.length<=5;
  toggle.textContent='Xem tới Top 20';
  toggle.setAttribute('aria-expanded','false');
  toggle.onclick=()=>{
    const expanded=toggle.getAttribute('aria-expanded')==='true';
    toggle.setAttribute('aria-expanded',String(!expanded));
    toggle.textContent=expanded?'Xem tới Top 20':'Thu gọn về Top 5';
    for(const card of Array.from($('results').children).slice(5))card.hidden=expanded;
  };
  displayed.forEach((result,index)=>{
    const card=document.createElement('article');card.className='result';card.hidden=index>=5;
    const rank=document.createElement('div');rank.className='rank';rank.textContent=String(index+1).padStart(2,'0');
    const body=document.createElement('div');const h=document.createElement('h3');h.textContent=result.title;
    const p=document.createElement('p');p.textContent=`${neural?'Đoạn khớp theo CNN':result.alignment?'Đoạn giai điệu đã căn chỉnh':'Đoạn tham chiếu gần nhất'} · ${seconds(result.match_start)} – ${seconds(result.match_end)}`;
    const audio=document.createElement('audio');audio.controls=true;audio.preload='none';audio.src=result.excerpt_url;
    body.append(h,p,audio);
    if(lastSearch){const choose=document.createElement('button');choose.className='textButton';choose.textContent='Chọn đây là bài đúng';choose.addEventListener('click',()=>{if(busy)return;$('correctSong').value=result.song_id;$('feedbackPanel').open=true;$('feedbackPanel').scrollIntoView({behavior:'smooth',block:'nearest'});});body.append(choose);}
    const metric=document.createElement('div');metric.className='metric';
    const strong=document.createElement('strong');strong.textContent=(result.rank_score??result.local_score).toFixed(4);
    const caption=document.createElement('span');caption.textContent=neural?`Điểm ${scorer}`:data.search_mode==='hybrid'?'Điểm kết hợp':melodyRanking?'Điểm giai điệu':`${scorer} cosine`;metric.append(strong,caption);
    card.append(rank,body,metric);$('results').append(card);
  });
}
async function runJob(path,options={},text='Đang tìm trong thư viện…'){
  if(busy||recording||recordPending)return;setBusy(true);message(text);
  try{const data=await request(path,{method:'POST',...options});return data;}
  catch(error){message(error.message,true);throw error;}
  finally{setBusy(false);}
}
$('queryFile').addEventListener('change',event=>{if(event.target.files[0])selectQuery(event.target.files[0],event.target.files[0].name);});
$('searchMode').addEventListener('change',()=>{clearRetry();updateModeHint();});
for(const id of ['trimSilence','bandpass','noiseReduction']){
  $(id).addEventListener('change',clearRetry);
}
$('libraryFilter').addEventListener('input',filterLibrary);
for(const link of document.querySelectorAll('.navItem'))link.addEventListener('click',()=>{for(const item of document.querySelectorAll('.navItem'))item.classList.toggle('active',item===link);});
async function searchAudio(headers, retry=false){
  try{
    const data=await runJob('/api/search',{body:queryBlob,headers},
      retry?'Đang tìm lại với K = 40…':'Đang tìm trong thư viện…');
    if(!data)return;
    renderResults(data);
    if(['cascade',...NEURAL_MODES].includes(data.search_mode)&&data.cascade_k===FIRST_K&&data.shortlist_size<data.library_size){
      retryHeaders={...headers,'X-Cascade-K':String(RETRY_K)};
      $('retrySearch').hidden=false;
    }
    message('Đã so khớp xong. Nghe đoạn tham chiếu để đối chiếu giai điệu.');
  }catch{}
}

$('search').addEventListener('click',()=>{
  if(!queryBlob||busy||recording||recordPending)return;
  clearRetry();
  const mode=$('searchMode').value;
  const headers={
    'Content-Type':queryBlob.type||'application/octet-stream',
    'X-Search-Mode':mode,
    'X-Query-Options':JSON.stringify({
      trim_silence:$('trimSilence').checked,
      bandpass:$('bandpass').checked,
      noise_reduction:Number($('noiseReduction').value),
    }),
  };
  if(['cascade',...NEURAL_MODES].includes(mode))headers['X-Cascade-K']=String(FIRST_K);
  return searchAudio(headers);
});
$('retrySearch').addEventListener('click',()=>{
  if(retryHeaders&&queryBlob)return searchAudio(retryHeaders,true);
});
$('saveFeedback').addEventListener('click',async()=>{
  if(!lastSearch||busy)return;
  if(!$('correctSong').value){$('feedbackStatus').textContent='Hãy chọn bài hát đúng trước khi lưu.';return;}
  const payload={search_id:lastSearch.search_id,correct_song_id:$('correctSong').value,confirm_others_wrong:$('confirmWrong').checked,speaker:$('speaker').value,split:$('feedbackSplit').value,note:$('feedbackNote').value};
  try{const data=await runJob('/api/feedback',{body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}},'Đang lưu bản thu và nhãn…');if(data){$('feedbackStatus').textContent=`Đã lưu bài đúng và ${data.negative_count} bài sai được xác nhận. Chưa cập nhật trọng số model.`;message('Đã lưu phản hồi trên máy.');}}catch{}
});
$('selfTest').addEventListener('click',async()=>{try{const data=await runJob('/api/self-test',{},'Đang kiểm tra bằng đoạn MP3 gốc…');if(data){renderResults(data);message('Pipeline đã chạy. Bước tiếp theo: thu giọng humming của bạn.');}}catch{}});
$('reindex').addEventListener('click',async()=>{try{const data=await runJob('/api/reindex',{},'Đang cập nhật thư viện…');if(data){renderLibrary(data.songs);message('Thư viện đã cập nhật.');}}catch{}});
$('songFile').addEventListener('change',async event=>{
  const file=event.target.files[0];if(!file)return;
  try{const data=await runJob('/api/add-song',{body:file,headers:{'X-File-Name':encodeURIComponent(file.name)}},'Đang tạo chỉ mục cho bài mới…');if(data){renderLibrary(data.songs);message('Đã thêm bài. Bạn có thể dùng humming để tìm ngay.');}}catch{}finally{event.target.value='';}
});
function wavBlob(frames,sampleRate){
  const count=frames.reduce((total,frame)=>total+frame.length,0),buffer=new ArrayBuffer(44+count*2),view=new DataView(buffer);
  const str=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
  str(0,'RIFF');view.setUint32(4,36+count*2,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);
  view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,count*2,true);
  let offset=44;for(const frame of frames)for(const sample of frame){const s=Math.max(-1,Math.min(1,sample));view.setInt16(offset,s<0?s*32768:s*32767,true);offset+=2;}
  return new Blob([buffer],{type:'audio/wav'});
}
async function stopRecording(){
  const current=recording;if(!current)return;recording=null;recordPending=true;setBusy(busy);
  clearInterval(current.interval);clearTimeout(current.timeout);
  current.source.disconnect();current.stream.getTracks().forEach(track=>track.stop());
  await new Promise(resolve=>setTimeout(resolve,100));current.node.port.onmessage=null;
  current.node.disconnect();await current.context.close();
  document.querySelector('.recordZone').classList.remove('recording');$('record').disabled=false;$('stop').hidden=true;
  $('recordLabel').textContent='Nhấn để ghi âm lại';$('recordHint').textContent='Audio được xử lý trên máy này';
  recordPending=false;selectQuery(wavBlob(current.frames,current.sampleRate),'Bản humming vừa thu',true);
}
$('record').addEventListener('click',async()=>{
  if(busy||recording||recordPending)return;
  let context=null,stream=null;recordPending=true;setBusy(busy);
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('Hãy mở demo bằng Chrome/Edge tại localhost để ghi âm.');
    context=new AudioContext();await context.resume();
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:$('micNoiseSuppression').checked,autoGainControl:false,channelCount:1}});
    await context.audioWorklet.addModule('/recorder-worklet.js');
    const node=new AudioWorkletNode(context,'sonara-recorder'),source=context.createMediaStreamSource(stream),mute=context.createGain();mute.gain.value=0;
    const current={context,stream,node,source,frames:[],sampleRate:context.sampleRate,started:performance.now()};
    node.port.onmessage=event=>current.frames.push(new Float32Array(event.data));
    source.connect(node);node.connect(mute);mute.connect(context.destination);recording=current;recordPending=false;setBusy(busy);
    $('stop').hidden=false;$('recordLabel').textContent='Đang ghi âm…';$('recordHint').textContent='Nhấn Dừng khi hát xong · tự dừng sau 30 giây';
    document.querySelector('.recordZone').classList.add('recording');$('timer').textContent='00:00';
    current.interval=setInterval(()=>$('timer').textContent=seconds((performance.now()-current.started)/1000),200);
    current.timeout=setTimeout(stopRecording,30000);message('Hãy ngân nga giai điệu, không cần mở nhạc nền.');
  }catch(error){stream?.getTracks().forEach(track=>track.stop());if(context)await context.close();recordPending=false;setBusy(busy);message(error.name==='NotAllowedError'?'Chưa được cấp quyền micro. Cho phép micro hoặc tải file humming đã thu.':error.message,true);}
});
$('stop').addEventListener('click',()=>stopRecording().catch(error=>message(error.message,true)));
refresh().catch(error=>message('Chưa kết nối được server: '+error.message,true));
