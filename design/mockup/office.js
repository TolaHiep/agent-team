/* Agent Studio mockup · văn phòng thông sàn bán hiện thực. Tọa độ theo OfficePlan, y lên trên. */
function buildOffice(canvas){
 const K=Kit, P=OfficePlan, scene=new K.Scene(), camera=new K.OrthographicCamera(-10,10,8,-8,.1,140)
 const renderer=new K.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
 renderer.setClearColor(0x000000,0)
 // Giới hạn số điểm ảnh khi màn rất rộng để dựng nhanh cả trên máy không có GPU.
 const ratio=()=>Math.max(1,Math.min(devicePixelRatio*1.12,1.8,Math.sqrt(2.6e6/Math.max(1,canvas.clientWidth*canvas.clientHeight))))
 renderer.setPixelRatio(ratio())
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=K.PCFSoftShadowMap
 renderer.shadowMap.autoUpdate=false
 const sun=new K.DirectionalLight(0xfff0d7,2.1)
 sun.position.set(-12,16,4)
 sun.castShadow=true
 Object.assign(sun.shadow.camera,{left:-19,right:19,bottom:-19,top:19,near:.5,far:60})
 sun.shadow.mapSize.set(3072,3072)
 sun.shadow.normalBias=.015
 sun.shadow.bias=-.0002
 scene.add(sun,new K.HemisphereLight(0xeaf3ff,0xedcab1,1.5))
 const rim=new K.DirectionalLight(0xfff4dd,.62);rim.position.set(-3,4,-7);scene.add(rim)
 const bounce=new K.DirectionalLight(0xe1eeff,.5);bounce.position.set(4,3,8);scene.add(bounce)
 const pi=Math.PI, white=0xf9fbff, ink=0x272e36, grey=0x535d6c, blue=0x2764ea, oak=0x996542, honey=0xc29c78
 const greens=[0x183f2d,0x5c8b41,0x416c2e,0x235034,0x88a54e]
 const steel=0x303c42, steel2=0x666f73, ivory=0xede6dc, stone=0xc4c3be
 // Một atlas cho mọi bề mặt gộp: gỗ sồi, vải lanh và đá mài.
 function materials(){
   const cv=document.createElement('canvas')
   cv.width=cv.height=1024
   const ctx=cv.getContext('2d'),data=ctx.createImageData(1024,1024)
   let seed=7357
   const rand=()=> (seed=seed*16807%2147483647)/2147483647
   const {sin,cos}=Math
   for(let y=0;y<1024;y++)for(let x=0;x<1024;x++){
     const vein=y+4*sin(.012*x+y*.036)+1.4*sin(.031*x)*sin(y*.098)+.8*cos(x*.003-y*.2)
     let l=255
     if(y<430)l=213+19*sin(vein*.33)+10*sin(vein*.73)+15*sin(vein*1.36)+10*sin(vein*3.44)+rand()*19
     else if(y<830)l=205+rand()*38+8*sin(y*2.32)+10*sin(x*1.34)+7*sin(y*.122)+5*cos(x*.067)
     else if(y<990)l=227+rand()*20+7*sin(vein*.08)+8*cos(vein*.051+x*.022)
     const i=(x+y*1024)*4
     data.data[i]=l;data.data[i+1]=l;data.data[i+2]=y<430?l-9:l;data.data[i+3]=255
   }
   ctx.putImageData(data,0,0)
   const map=new K.CanvasTexture(cv);map.colorSpace=K.SRGBColorSpace;map.anisotropy=4
   return map
 }
 const oakTints=[oak,honey,0x916d55,0xd8b594,0xac7956,0x986949,0xedcfac,0xdeb38e,0xd2a37e,0xe4c3a6,0x8a5f43,0x7a523a]
 const solid=new K.MeshStandardMaterial({vertexColors:true,side:K.DoubleSide,roughness:.76,map:materials()})
 const targets={}, floors={}, highWalls=[], lowWalls=[]
 let seed=2414,directorChair
 function rnd(){seed=(seed*16807)%2147483647;return seed/2147483647}
 function node(p,x,y,z,angle=0,o=new K.Group()){p.add(o);o.position.set(x,y,z);o.rotation.y=angle;return o}
 function shape(p,g,c,x,y,z){const mesh=node(p,x,y,z,0,new K.Mesh(g,solid));mesh.userData.tint=c;return mesh}
 function box(p,c,x,y,z,w,h,d,r=0){return shape(p,r?new K.RoundedBoxGeometry(w,h,d,1,r):new K.BoxGeometry(w,h,d),c,x,y,z)}
 function pole(p,c,x,y,z,r,h,b=r,n=20){return shape(p,new K.CylinderGeometry(r,b,h,n),c,x,y,z)}
 function bulb(p,c,x,y,z,w,h=w,d=w){const b=shape(p,new K.SphereGeometry(1,12,9),c,x,y,z);b.scale.set(w,h,d);return b}
 function sticker(p,x,y,z,w,h,paint){
   const cv=document.createElement('canvas')
   cv.width=512;cv.height=Math.round(512*h/w)
   paint(cv.getContext('2d'),cv.width,cv.height)
   const map=new K.CanvasTexture(cv);map.colorSpace=K.SRGBColorSpace
   return node(p,x,y,z,0,new K.Mesh(new K.PlaneGeometry(w,h),new K.MeshBasicMaterial({map,transparent:true})))
 }
 const shadows=new Map()
 function shade(p,x,y,z,w,h,amount=.28){
   if(!shadows.has(amount)){
     const cv=document.createElement('canvas');cv.width=cv.height=96
     const ctx=cv.getContext('2d'),g=ctx.createRadialGradient(48,48,1,48,48,48)
     for(const t of [0,.28,.58,.8,1])g.addColorStop(t,'rgba(24,21,23,'+(amount*(1-t*t)**3)+')')
     ctx.fillStyle=g;ctx.fillRect(0,0,96,96)
     shadows.set(amount,new K.MeshBasicMaterial({map:new K.CanvasTexture(cv),transparent:true,depthWrite:false}))
   }
   const patch=node(p,x,y,z,0,new K.Mesh(new K.PlaneGeometry(w,h),shadows.get(amount)))
   patch.rotation.x=-pi/2
   return patch
 }
 // Gộp hình học tô màu theo từng cụm, giữ khả năng chọn bàn.
 function pack(p){
   const parts=[],meshes=[]
   p.updateWorldMatrix(true,true)
   const inverse=p.matrixWorld.clone().invert()
   p.traverse(m=>{
     if(m.material!==solid)return
     const g=m.geometry.index?m.geometry.toNonIndexed():m.geometry
     g.applyMatrix4(inverse.clone().multiply(m.matrixWorld))
     const {uv}=g.attributes,{tint,finish}=m.userData
     const kind=finish||(oakTints.includes(tint)?'oak':'')
     const offset=rnd()*.1
     for(let i=0;i<uv.count;i++){
       const u=uv.getX(i),v=uv.getY(i)
       if(kind==='oak')uv.setXY(i,.03+.94*u,.61+offset+v*.27)
       else if(kind==='linen')uv.setXY(i,.03+.94*u,.21+v*.35)
       else if(kind==='stone')uv.setXY(i,.02+.96*u,.05+v*.13)
       else uv.setXY(i,.5,.015)
     }
     const count=g.attributes.position.count,colors=new Float32Array(count*3),color=new K.Color(tint)
     for(let i=0;i<count;i++)color.toArray(colors,i*3)
     g.setAttribute('color',new K.BufferAttribute(colors,3))
     parts.push(g);meshes.push(m)
   })
   meshes.forEach(m=>m.removeFromParent())
   const merged=new K.Mesh(K.mergeGeometries(parts,false),solid)
   p.add(merged);merged.receiveShadow=merged.castShadow=true
   return merged
 }
 function leaf(t,x,y,z,size,width,tilt,turn,color){
   const geo=new K.PlaneGeometry(1,1,4,8),pos=geo.attributes.position
   for(let j=0;j<=8;j++)for(let k=0;k<=4;k++){
     const a=j/8,edge=k/2-1,span=Math.pow(Math.sin(a*pi),.76)*width
     pos.setXYZ(j*5+k,size*(a*tilt+.48*a*a),size*(a-.83*a*a)+span*(.4*Math.abs(edge)+.15*edge),span*edge)
   }
   geo.computeVertexNormals()
   shape(t,geo,color,x,y,z).rotation.y=turn
 }
 function limb(p,color,a,b,r1,r2=r1,n=9){
   const start=new K.Vector3(...a),end=new K.Vector3(...b),m=start.clone().lerp(end,.5),v=end.sub(start)
   const part=pole(p,color,m.x,m.y,m.z,r2,v.length(),r1,n)
   part.quaternion.setFromUnitVectors(new K.Vector3(0,1,0),v.normalize())
   return part
 }
 function plant(p,x,y,z,s=1,c=white){
   const t=node(p,x,y,z);t.scale.setScalar(s)
   shade(t,0,.075,0,1.84,1.67,.54)
   pole(t,c,0,.34,0,.435,.68,.316,32)
   pole(t,c,0,.668,0,.443,.052,.444,32)
   pole(t,0x42332b,0,.693,0,.422,.013)
   for(let i=0;i<6;i++){
     const stem=node(t,0,.68,0,i*2.4),h=.36+i*.219+rnd()*.21,bx=.16+.18*rnd()
     limb(stem,greens[0],[0,0,0],[bx,h,0],.022,.008,6)
     for(let k=0;k<5;k++){const q=.45+.13*k;leaf(stem,bx*q,h*q,0,.44+rnd()*.47,.104+rnd()*.09,.10+rnd()*.51,(k%2?1:-1)*(.33+rnd()*1.17),greens[(i+k)%5])}
   }
   return t
 }
 // Bụi cây thấp cho bồn phân khu.
 function shrub(p,x,y,z,s=1){
   const t=node(p,x,y,z);t.scale.setScalar(s)
   for(let i=0;i<9;i++){const stem=node(t,0,0,0,i*.7+rnd());for(let k=0;k<3;k++)leaf(stem,.02*k,0,0,.34+rnd()*.3,.1+rnd()*.06,.2+rnd()*.6,(k-1)*.9,greens[(i+k)%5])}
   return t
 }
 function books(p,x,y,z,n,depth=.42){
   let offset=0
   for(let i=0;i<n;i++){
     const h=.3+rnd()*.22,w=.11+rnd()*.09
     box(p,[0x805633,grey,white,0x385653,0xa2a7a4,ink][i%6],x+offset,y+h/2,z,w,h,depth,.012)
     offset+=w+.015
   }
 }
 function contour(p,c,rows,n=18){
   const geo=new K.PlaneGeometry(1,1,n,rows.length-1),pos=geo.attributes.position
   rows.forEach(([y,w,d,z=0,dx=0],j)=>{for(let k=0;k<=n;k++){const a=2*pi*k/n;pos.setXYZ(j*(n+1)+k,dx+w*Math.sin(a),y,z-d*Math.cos(a))}})
   geo.computeVertexNormals()
   return shape(p,geo,c,0,0,0)
 }
 function face(p,id,skin,hair){
   const long=[1,4,7,9].includes(id)
   const h=node(p,0,.705,.061,-.09);h.rotation.x=.078
   contour(h,skin,[[-.133,.018,.032,.052],[-.121,.046,.056,.048],[-.088,.074,.085,.029],[-.033,.093,.107,.01],[.005,.094,.103,.005],[.059,.095,.113,0],[.105,.083,.092,0],[.133,.028,.048]])
   bulb(h,long?0xa45948:0x964e3a,0,-.082,.114,.024,.004,.005)
   bulb(h,skin,0,-.035,.115,.013,.034,.014).rotation.x=-.22
   bulb(h,skin,0,-.052,.125,.016,.011,.013)
   for(const side of [-1,1]){
     bulb(h,skin,.094*side,-.028,-.008,.013,.027,.016)
     bulb(h,hair,.042*side,-.004,.102,.021,.004,.005).rotation.z=-side*.14
     bulb(h,0xe8d5c8,.04*side,-.02,.106,.015,.005,.005)
     bulb(h,0x271d19,.04*side,-.02,.11,.006,.006,.004)
   }
   contour(h,hair,[[-.088,.047,.025,-.064],[-.048,.083,.055,-.061],[.015,.102,.092,-.032],[.053,.108,.118,-.012],[.092,.109,.122,-.005],[.126,.087,.10,-.004],[.151,.057,.069,.003],[.163,.001,.001,.004]])
   for(let j=0;j<7;j++){const lock=bulb(h,hair+0x030303*(j%3),.009-j*.006,.101+j*.005,.079-j*.017,.104,.041,.061);lock.rotation.z=.28;lock.rotation.y=-.22}
   for(const side of [-1,1])bulb(h,hair,side*.09,.032,.03,.012,.063,.034)
   if(long){
     contour(h,hair,[[-.237,.05,.026,-.105],[-.213,.108,.061,-.098],[-.158,.121,.064,-.081],[-.082,.106,.074,-.064],[.022,.111,.082,-.055],[.109,.094,.104,-.025]])
     bulb(h,hair,-.082,.012,.053,.027,.094,.042).rotation.z=-.19
     if(id===4||id===9)bulb(h,hair,0,.094,-.114,.075,.083,.078)
   }
   if([0,2,5,7,10].includes(id)){
     for(const side of [-1,1]){
       box(h,ink,.089*side,-.012,.051,.006,.008,.131).rotation.y=-side*.141
       for(const y of [-.039,.002])box(h,ink,.042*side,y,.116,.067,.006,.006)
       for(const x of [.011,.074])box(h,ink,x*side,-.019,.116,.005,.038,.005)
     }
     box(h,ink,0,-.012,.118,.019,.005,.005)
   }
   if(id===5||id===8){
     for(const side of [-1,1]){bulb(h,ink,.111*side,-.006,0,.028,.05,.041);bulb(h,0x697689,.133*side,-.006,0,.008,.033,.026)}
     for(let j=0;j<14;j++){const at=a=>[.121*Math.cos(a),.036+.135*Math.sin(a),0];limb(h,ink,at(j*pi/14),at((j+1)*pi/14),.012,.012,6)}
   }
   return h
 }
 function jacket(p,id,shirt,skin){
   const suit=[2,3,6,8,10].includes(id),contrast=suit?0xf4f0eb:shirt
   contour(p,shirt,[[-.037,.149,.1],[.014,.183,.122],[.075,.172,.111],[.124,.158,.107],[.161,.166,.109],[.193,.156,.108],[.363,.197,.124,.009],[.441,.217,.121,.018],[.49,.219,.109,.024],[.521,.157,.084,.031],[.555,.067,.062,.027],[.559,.001,.001,.03]])
   pole(p,skin,0,.561,.038,.054,.14,.063)
   pole(p,contrast,0,.541,.035,.07,.041,.085)
   if(suit){
     contour(p,contrast,[[.283,.003,.003,.132],[.482,.089,.014,.126],[.544,.057,.018,.089]])
     for(const side of [-1,1]){const flap=box(p,shirt+0x080807,side*.071,.408,.128,.055,.224,.014,.006);flap.rotation.z=-side*.41}
     if(id===2){limb(p,0x774133,[0,.307,.14],[0,.486,.153],.018,.012);bulb(p,0x774133,0,.494,.153,.021,.021,.009)}
     for(const y of [.194,.249])bulb(p,0x202731,0,y,.118,.009,.009,.005)
   }else if(id===5){
     bulb(p,0x1d395d,0,.462,-.058,.17,.108,.117)
     for(const side of [-1,1])limb(p,0xd7dce3,[side*.072,.485,.14],[side*.056,.339,.14],.004)
   }
 }
 let coder,coderArm,coderHead
 function chair(t,c=ink){
   pole(t,ink,0,.283,0,.037,.327)
   for(let i=0;i<5;i++){const arm=node(t,0,0,0,1.257*i);limb(arm,steel,[0,.174,0],[.325,.117,0],.032,.021);bulb(arm,ink,.31,.079,0,.036)}
   box(t,c,0,.442,0,.515,.097,.497,.042)
   box(t,steel,0,.789,-.215,.485,.623,.081,.037).rotation.x=-.11
   for(const s of [-1,1]){box(t,steel,s*.253,.551,0,.034,.218,.056);box(t,ink,s*.253,.659,.045,.059,.042,.22,.014)}
 }
 function adult(p,id){
   const skin=[0xd3a582,0xc68f63,0xe4b38f,0xb98865,0xf0bb96,0xc38964][id%6]
   const hair=[0x332a22,0x463425,0x292628,0x655649,0x513226,0x232121][id%6]
   const shirt=[0x637684,0xeadace,0x243340,0xb0bad0,0x926950,0x23466f,0xd4d5d3,0x4a5951,0x343c4b,0xd8b396,0x46606f][id]
   const t=node(p,.18,0,-.52,-.19)
   shade(t,0,.035,0,1.5,1.55,.7)
   chair(t)
   if(id===2){directorChair=t;t.removeFromParent();pack(t);return}
   for(const s of [-1,1]){
     const pants=id%3?0x3b424d:0x57545a
     limb(t,pants,[s*.093,.535,-.04],[s*.107,.492,.394],.097,.074)
     limb(t,pants,[s*.107,.51,.388],[s*.158,.119,.482],.077,.049)
     box(t,ink,s*.158,.103,.536,.123,.111,.239,.046)
   }
   const upper=node(t,0,.533,0);upper.rotation.x=.09
   jacket(upper,id,shirt,skin)
   const head=face(upper,id,skin,hair)
   if(id===5){coder=upper;coderHead=head}
   for(const s of [-1,1]){
     const arm=node(upper,s*.19,.456,.02)
     bulb(arm,shirt,0,0,0,.065,.071,.067)
     limb(arm,shirt,[0,.009,0],[s*.047,-.209,.089],.067,.053,12)
     bulb(arm,shirt,s*.047,-.209,.089,.054)
     limb(arm,shirt,[s*.047,-.209,.089],[-s*.011,-.18,.302],.053,.045,12)
     limb(arm,shirt,[-s*.01,-.18,.299],[-s*.036,-.165,.382],.042,.036,12)
     limb(arm,skin,[-s*.035,-.165,.378],[-s*.055,-.157,.442],.033,.028)
     bulb(arm,skin,-s*.066,-.157,.467,.041,.024,.063)
     if(id===5&&s===1)coderArm=arm
   }
 }
 function monitor(t,x,z,turn,dark,code){
   const m=node(t,x,.755,z,turn)
   box(m,steel,0,.018,0,.34,.027,.197)
   box(m,steel,0,.181,0,.064,.337,.05)
   box(m,ink,0,.376,0,.873,.478,.035,.008)
   box(m,steel2,0,.376,.02,.164,.109,.019,.009)
   sticker(m,0,.376,-.019,.845,.451,(ctx,W,H)=>{
     ctx.fillStyle=dark?'#1b3045':'#eceef0';ctx.fillRect(0,0,W,H)
     for(let i=0;i<14;i++){ctx.fillStyle=(code?['#84bda8','#97b8c2','#c9a96a']:['#418aaa','#b09562','#429887'])[i%3];ctx.fillRect(48+(i%3)*20,26+i*16,64+rnd()*293,8)}
   }).rotation.y=pi
 }
 // Bàn làm việc: mặt gỗ, chân thép, màn hình, ghế và người ngồi.
 function desk(id,x,z){
   const t=node(scene,x,0,z)
   shade(t,0,.037,0,4.19,3.21,.52)
   const surface=id===2?0x7a523a:(id<5?0xdeb38e:0xedcfac),w=id===2?2.77:2.176
   box(t,surface,0,.726,.386,w,.058,.898,.009)
   for(const s of [-1,1]){
     const edge=s*(w/2-.139)
     shade(t,edge,.041,.386,.51,1.46,.58)
     for(const zz of [.036,.733])box(t,steel,edge,.377,zz,.044,.691,.046)
     box(t,steel,edge,.056,.386,.052,.052,.76)
     box(t,steel,edge,.673,.386,.052,.052,.76)
   }
   box(t,0x393f47,0,.758,.281,1.072,.013,.562)
   box(t,ink,.093,.776,.108,.489,.016,.151)
   for(let j=0;j<4;j++)box(t,grey,.093,.789,.066+j*.029,.469,.003,.012)
   bulb(t,steel,.436,.779,.117,.038,.024,.063)
   shade(t,-.354,.758,.533,.97,.47,.53)
   monitor(t,-.354,.533,.296,id%2,false)
   if(id===5||id===6)monitor(t,.533,.546,-.171,true,true)
   box(t,ivory,-.81,.765,.245,.278,.018,.321).rotation.y=-.178
   pole(t,id%2?ink:white,.641,.821,.246,.046,.129)
   if(id===5||id===6){const notes=node(t,-.818,.81,.652,-.21);for(const k of [-1,1])box(notes,k>0?0xffdf9d:0xb8d8f2,k*.075,0,0,.134,.14,.006).rotation.x=-.36}
   if(id===7||id===8)for(let k=0;k<3;k++){
     const device=node(t,.565+k*.168,.766,.531,.116)
     box(device,ink,0,.142,0,.148,.264,.038,.017).rotation.x=.17
     box(device,[0x4592a4,0x397cc8,0x288c6e][k],0,.142,.021,.131,.234,.008).rotation.x=.17
     box(device,steel,0,.017,0,.158,.032,.133)
   }
   if(id>=9)for(let j=0;j<4;j++){const book=node(t,.655,.775+j*.032,.53,j*.164);box(book,[0x2f5d60,0xd0ab65,0x775d52,0x3f5866][j],0,0,0,.324,.031,.442)}
   if(id<5&&id!==2&&id%2===0)plant(t,.883,.758,.541,.216,ivory)
   if(id===2){
     plant(t,1.18,.758,.62,.2,ink)
     books(t,-1.2,.755,.62,4,.3)
   }else{
     box(t,ivory,.708,.356,.382,.419,.612,.675,.01)
     for(const h of [.276,.48])box(t,steel2,.708,h,.724,.381,.01,.01)
   }
   adult(t,id)
   if(id===5){
     const seat=coder.parent
     coder.removeFromParent();coderHead.removeFromParent();coderArm.removeFromParent()
     pack(coder);pack(coderHead);pack(coderArm)
     coder.add(coderArm,coderHead)
     targets[id]=pack(t)
     seat.add(coder)
   }else targets[id]=pack(t)
   if(id===2)t.add(directorChair)
   return t
 }
 // Kính có khung thép, phản chiếu bầu trời nhạt.
 const reflection=document.createElement('canvas');reflection.width=reflection.height=256
 const pane=reflection.getContext('2d'),sky=pane.createLinearGradient(0,0,0,256)
 sky.addColorStop(0,'#d5f4ff80');sky.addColorStop(.56,'#81b0bb20');sky.addColorStop(1,'#46738088')
 pane.fillStyle=sky;pane.fillRect(0,0,256,256);pane.transform(1,0,-.38,1,0,0)
 for(const i of [0,1,2,3]){pane.fillStyle='#efffff2b';pane.fillRect(6+i*99,0,64,256);pane.fillRect(76+i*99,0,4,256)}
 const skyline=new K.CanvasTexture(reflection);skyline.colorSpace=K.SRGBColorSpace
 const glassOuter=new K.MeshBasicMaterial({map:skyline,transparent:true,opacity:.62,depthWrite:false,side:K.DoubleSide})
 const glassInner=new K.MeshBasicMaterial({color:0xdff1f7,transparent:true,opacity:.2,depthWrite:false,side:K.DoubleSide})
 function glass(p,x,z,w,h,rotation=0,panes=2,frame=.036,material=glassOuter){
   const g=node(p,x,0,z,rotation)
   for(const y of [.053,h-.02])box(g,steel,0,y,0,w,.061,.075)
   for(let i=0;i<=panes;i++)box(g,steel,i*w/panes-w/2,h/2,0,frame,h,.063)
   node(g,0,h/2,0,0,new K.Mesh(new K.PlaneGeometry(w,h),material))
   return g
 }
 const {FLOOR,OUTER,zones,desks}=P
 // Nền ngoài nhà (không bao giờ lộ ở góc nhìn mặc định) và sàn toà nhà.
 const ground=node(scene,0,-.34,0,0,new K.Mesh(new K.PlaneGeometry(260,260),new K.MeshStandardMaterial({color:0xd8dde0,roughness:.9})))
 ground.rotation.x=-pi/2;ground.receiveShadow=true
 // Sàn đá phần chung quanh 6 khu: một tấm lớn lặp hoa văn gạch 1 m, cùng tông với gạch lối đi.
 const tileCanvas=document.createElement('canvas');tileCanvas.width=tileCanvas.height=512
 const tc=tileCanvas.getContext('2d')
 for(let i=0;i<4;i++)for(let j=0;j<4;j++){
   tc.fillStyle=['#dfd8cd','#dcd9d0','#e1ddd4','#deD9ce'][Math.floor(rnd()*4)];tc.fillRect(i*128,j*128,128,128)
   for(let k=0;k<60;k++){tc.fillStyle=rnd()>.5?'#ffffff14':'#8a7c6a12';tc.fillRect(i*128+rnd()*110,j*128+rnd()*124,14+rnd()*4,2)}
   tc.strokeStyle='#c8c0b3';tc.lineWidth=2;tc.strokeRect(i*128,j*128,128,128)
 }
 const tileMap=new K.CanvasTexture(tileCanvas);tileMap.colorSpace=K.SRGBColorSpace;tileMap.anisotropy=8
 tileMap.wrapS=tileMap.wrapT=1000
 const OW=OUTER.x1-OUTER.x0,OD=OUTER.z1-OUTER.z0
 tileMap.repeat.set(OW/4,OD/4)
 const hall=node(scene,(OUTER.x0+OUTER.x1)/2,-.012,(OUTER.z0+OUTER.z1)/2,0,new K.Mesh(new K.PlaneGeometry(OW,OD),new K.MeshStandardMaterial({map:tileMap,roughness:.76})))
 hall.rotation.x=-pi/2;hall.receiveShadow=true
 const base=node(scene,0,0,0)
 const cx=(FLOOR.x0+FLOOR.x1)/2,cz=(FLOOR.z0+FLOOR.z1)/2,FW=FLOOR.x1-FLOOR.x0+.6,FD=FLOOR.z1-FLOOR.z0+.6
 box(base,steel2,cx,-.2,cz,FW-.6,.24,FD-.6)
 box(base,ivory,cx,-.07,cz,FW-.6,.12,FD-.6)
 for(let x=FLOOR.x0;x<FLOOR.x1;x+=1)for(let z=FLOOR.z0;z<FLOOR.z1;z+=1){
   box(base,[0xefe6da,0xebe8de,0xf0ece2,0xeee9df][Math.floor(rnd()*4)],x+.5,-.006,z+.5,.99,.012,.99).userData.finish='stone'
 }
 pack(base)
 // Sàn từng khu: thảm có viền gỗ, Phòng Trưởng phòng lát gỗ óc chó.
 for(const [id,zone] of Object.entries(zones)){
   const [x0,z0,x1,z1]=zone.rect,p=node(scene,(x0+x1)/2,0,(z0+z1)/2)
   const inset=id==='director'?.06:.32,w=x1-x0-inset*2,d=z1-z0-inset*2
   if(id==='director'){
     for(let i=0;i<Math.floor(d/.216);i++){
       const zz=-d/2+.108+i*.216,joint=rnd()*3-1.5
       for(const sign of [-1,1]){const ww=w/2-joint*sign;box(p,[0x8a5f43,0x7a523a,0x936649,0x845a3f][Math.floor(rnd()*4)],joint+sign*ww/2,.012,zz,ww-.009,.02,.209)}
     }
     box(p,0x8d908b,0,.026,-.3,5.2,.008,4.6).userData.finish='linen'
   }else{
     box(p,0xb98d66,0,.01,0,w+.12,.016,d+.12)
     box(p,zone.floor,0,.02,0,w,.016,d).userData.finish='linen'
   }
   floors[id]=pack(p)
   floors[id].userData.zone=id
 }
 // Kệ thấp (hàng sau), bồn cây (hàng trước), kệ sách phân khu (giữa các khu hàng trước).
 for(const {kind,rect:[x0,z0,x1,z1]} of P.partitions){
   const p=node(scene,(x0+x1)/2,0,(z0+z1)/2),w=x1-x0,d=z1-z0
   if(kind==='credenza'){
     shade(p,0,.03,0,w+.6,1.1,.5)
     box(p,0x916d55,0,.4,0,w,.8,d)
     for(let i=0;i<Math.round(w/.9);i++)box(p,honey,-w/2+.45+i*(w/Math.round(w/.9)),.43,d/2+.012,w/Math.round(w/.9)-.02,.66,.02)
     box(p,ivory,0,.83,0,w+.04,.06,d+.06)
     // Kệ mang bảng tên thì mặt kệ để trống cho chân bảng.
     const holds=Math.abs((x0+x1)/2)<7
     if(!holds){books(p,-w/2+.25,.86,0,5,.3);plant(p,w/2-.42,.86,0,.26,ink)}
   }else if(kind==='planter'){
     shade(p,0,.03,0,w+.5,1.1,.45)
     box(p,0xd9d3c8,0,.26,0,w,.52,d,.02).userData.finish='stone'
     box(p,0x3b3027,0,.5,0,w-.08,.04,d-.08)
     for(let x=-w/2+.4;x<w/2-.2;x+=.62)shrub(p,x,.5,0,.62+rnd()*.25)
   }else{
     shade(p,0,.03,0,1.1,d+.6,.45)
     for(const y of [.06,.56,1.06])box(p,honey,0,y,0,w,.05,d)
     for(const zz of [-d/2,-d/6,d/6,d/2])box(p,steel,0,.56,zz,w,1.1,.04)
     for(let zz=-d/2+.3;zz<d/2-.6;zz+=1.3){
       const row=node(p,0,0,zz,pi/2);books(row,0,.085,0,4,.32);books(row,.2,.585,0,3,.32)
     }
     for(const zz of [d/2-3,d/2-.6])plant(p,0,1.09,zz,.24,ivory) // đầu kệ phía lối đi để trống, không che bảng tên
   }
   pack(p)
 }
 // Phòng Trưởng phòng: vách kính khung thép, cửa mở ra hành lang chung.
 const office=node(scene,0,0,0)
 const [rx0,rz0,rx1,rz1]=zones.director.rect,H=2.4
 glass(office,rx0,(rz0+rz1)/2,rz1-rz0,H,pi/2,6,.04,glassInner)
 glass(office,rx1,(rz0+rz1)/2,rz1-rz0,H,pi/2,6,.04,glassInner)
 glass(office,(rx0+P.DOOR.x0)/2,rz1,P.DOOR.x0-rx0,H,0,4,.04,glassInner)
 glass(office,(P.DOOR.x1+rx1)/2,rz1,rx1-P.DOOR.x1,H,0,1,.04,glassInner)
 box(office,steel,(P.DOOR.x0+P.DOOR.x1)/2,H-.03,rz1,P.DOOR.x1-P.DOOR.x0,.07,.08)
 const leafGroup=node(office,P.DOOR.x0,0,rz1,pi/2)
 glass(leafGroup,.58,0,1.15,H-.12,0,1,.05,glassInner)
 box(leafGroup,0x9aa3a8,1.02,1.05,.06,.03,.5,.03)
 for(const s of [-1,1]){
   const seat=node(office,s*.75,0,-5.1,pi+s*.22)
   shade(seat,0,.029,0,1.35,1.24,.46)
   for(const k of [-1,1])for(const j of [-1,1])box(seat,steel,k*.287,.214,j*.241,.029,.39,.034)
   box(seat,0x986544,0,.418,0,.681,.147,.652,.058)
   box(seat,0x986544,0,.703,-.271,.68,.59,.111,.054)
   for(const k of [-1,1])box(seat,0x986544,k*.312,.55,-.026,.088,.32,.601,.037)
   plant(office,s*3.25,0,-10.2,.62,0x605b51)
 }
 pack(office)
 // Tường sau toà nhà: kính suốt. Vách bắc Phòng Trưởng phòng: gỗ sồi xẻ rãnh có chữ phát sáng.
 function rearWall(){
   const rear=node(scene,0,0,OUTER.z0)
   glass(rear,(OUTER.x0+OUTER.x1)/2,0,OW,2.85,0,60,.063)
   box(rear,steel,0,2.85,0,OW,.05,.09)
   pack(rear);rear.userData.side='north';highWalls.push(rear)
   const feature=node(scene,0,0,rz0)
   box(feature,ivory,0,1.2,-.06,rx1-rx0,2.4,.14)
   for(let x=rx0+.06;x<rx1-.04;x+=.095)box(feature,0x986949,x,1.19,.05,.084,2.36,.1)
   for(const y of [.19,2.26])box(feature,0xffe7b0,0,y,.11,5.6,.022,.03)
   sticker(feature,0,1.48,.12,4.3,1.37,(ctx)=>{
     ctx.shadowBlur=14;ctx.shadowColor='#241203'
     ctx.font='600 58px Arial';ctx.fillStyle='#fff9ed';ctx.fillText('Agent Studio',107,101)
     ctx.translate(9,34)
     for(const path of ['M44 0L84 21L44 43L4 21Z M44 14L31 21L44 28L57 21Z','M4 30L40 51V92L4 71Z','M84 30L48 51V92L84 71Z'])ctx.fill(new Path2D(path),'evenodd')
   })
   pack(feature)
 }
 rearWall()
 // Ba mặt còn lại: tường kính cao khi ở phía xa camera, gờ thấp khi ở phía gần.
 for(const [side,x,z,len,rot] of [['west',OUTER.x0,(OUTER.z0+OUTER.z1)/2,OD,pi/2],['east',OUTER.x1,(OUTER.z0+OUTER.z1)/2,OD,pi/2],['south',(OUTER.x0+OUTER.x1)/2,OUTER.z1,OW,0]]){
   const high=node(scene,0,0,0)
   glass(high,x,z,len,2.85,rot,Math.round(len/1.6),.063)
   pack(high);high.userData.side=side;highWalls.push(high)
   const low=node(scene,x,0,z,rot)
   box(low,stone,0,.16,0,len,.32,.2).userData.finish='stone'
   box(low,steel,0,.33,0,len,.03,.22)
   pack(low);low.userData.side=side;lowWalls.push(low)
 }
 // Kệ sát tường sau của hai khu hàng sau: tủ thấp, màn hình treo, đèn hắt.
 const lamp=document.createElement('canvas');lamp.width=lamp.height=128
 const lampCtx=lamp.getContext('2d'),light=lampCtx.createRadialGradient(64,64,0,64,64,64)
 light.addColorStop(0,'#fffde5');light.addColorStop(1,'#fffde500');lampCtx.fillStyle=light;lampCtx.fillRect(0,0,128,128)
 const warmLight=new K.CanvasTexture(lamp)
 for(const [kind,x,z] of P.furniture){
   const p=node(scene,x,0,z)
   if(kind==='shelf-wall'){
     shade(p,0,.024,.1,7,2.2,.55)
     box(p,0x916d55,0,.39,0,5.4,.78,.58)
     for(let i=0;i<6;i++)box(p,honey,-2.25+i*.9,.42,.3,.88,.68,.04)
     box(p,ivory,0,.81,0,5.45,.07,.64)
     books(p,-2.2,.85,0,6)
     plant(p,2.0,.85,.05,.3,ink)
     box(p,steel,0,1.95,-.25,2.78,1.43,.08)
     sticker(p,0,1.95,-.2,2.64,1.31,(ctx,w,h)=>{
       if(x<0){
         ctx.fillStyle='#25495d';ctx.fillRect(0,0,w,h)
         for(let i=0;i<15;i++){ctx.fillStyle='#94c7cf';ctx.fillRect(i*30+35,h-27,19,-(rnd()*100+13+i*5))}
       }else{
         ctx.fillStyle='#f5f5f4';ctx.fillRect(0,0,w,h)
         for(let i=0;i<5;i++)for(let j=0;j<[2,1,4,3,2][i];j++){ctx.fillStyle=['#f6ca73','#aecaca','#e58f6a','#8eb4dc','#c2d6c9'][i];ctx.fillRect(35+i*92,30+j*52,66,40)}
       }
     })
     for(const k of [-1,1]){
       box(p,0x907353,k*2.2,2.05,-.2,.12,.42,.12)
       const glow=shade(p,k*2.2,2.0,-.27,1.8,2.3,.41);glow.rotation.x=0;glow.material=glow.material.clone();glow.material.color.setHex(0xffc076);glow.material.map=warmLight
     }
   }else if(kind==='meeting'){
     shade(p,0,.03,0,3.6,2.6,.5)
     box(p,0xdeb38e,0,.74,0,2.4,.06,1.1,.02)
     for(const s of [-1,1])box(p,steel,s*.9,.37,0,.06,.72,.7)
     for(const [sx,sz,r] of [[-.6,-.85,0],[.6,-.85,0],[-.6,.85,pi],[.6,.85,pi]]){const c=node(p,sx,0,sz,r);chair(c,0x4a5951)}
     plant(p,1.6,0,-.9,.5,ivory)
   }else if(kind==='sofa'){
     box(p,0xc9bfae,0,.012,0,3.1,.02,2.4).userData.finish='linen'
     shade(p,0,.03,.6,3.4,1.4,.5)
     box(p,0x5d6e73,0,.25,.75,2.5,.34,.8,.06)
     box(p,0x5d6e73,0,.55,1.08,2.5,.5,.2,.06)
     for(const s of [-1,1])box(p,0x5d6e73,s*1.2,.42,.75,.18,.36,.8,.05)
     box(p,0xdeb38e,0,.36,-.35,1.2,.05,.7,.02)
     for(const s of [-1,1])pole(p,steel,s*.5,.17,-.35,.02,.34)
     plant(p,-1.55,0,.85,.48,0x605b51)
   }else if(kind==='bench'){
     shade(p,0,.03,0,3.8,1.6,.5)
     box(p,ivory,0,.42,0,3.2,.84,.62)
     for(let i=0;i<4;i++)box(p,i%2?stone:ivory,-1.2+i*.8,.42,.315,.78,.74,.02)
     box(p,honey,0,.86,0,3.24,.05,.66)
     box(p,0xdedfe0,-.8,1.03,0,.62,.3,.48,.03)
     box(p,ink,-.8,1.19,.05,.5,.03,.3)
     books(p,.2,.88,0,5,.3)
     plant(p,1.35,.88,0,.26,ink)
   }else if(kind==='lounge'){
     box(p,0xb7c2c4,0,.012,0,3.2,.02,2.6).userData.finish='linen'
     for(const s of [-1,1]){
       const c=node(p,s*.95,0,.2,-s*.5)
       shade(c,0,.03,0,1.3,1.2,.45)
       box(c,0xb07a52,0,.3,0,.8,.24,.78,.08)
       box(c,0xb07a52,0,.58,-.33,.8,.4,.16,.07)
       for(const k of [-1,1])box(c,0xb07a52,k*.36,.45,0,.12,.22,.74,.05)
     }
     pole(p,ivory,0,.27,-.2,.42,.04,.42,32)
     pole(p,steel,0,.13,-.2,.04,.26)
     plant(p,1.5,0,-1.0,.55,ivory)
   }else if(kind==='pantry'){
     shade(p,0,.03,0,7.6,1.8,.5)
     box(p,ivory,0,.45,0,6.8,.9,.64)
     for(let i=0;i<8;i++)box(p,i%3?stone:honey,-3.0+i*.86,.44,.325,.84,.8,.02)
     box(p,0xe9e4dc,0,.92,0,6.86,.05,.7).userData.finish='stone'
     box(p,steel,-2.2,1.12,-.05,.4,.36,.34,.03)
     box(p,ink,-2.2,1.12,.12,.3,.22,.02)
     for(let i=0;i<4;i++)pole(p,[white,0x2f5d60,0xd0ab65,white][i],-1.4+i*.16,1.0,.05,.045,.12)
     for(const x of [-1.4,0,1.4]){const st=node(p,x,0,1.05);pole(st,steel,0,.33,0,.03,.66);pole(st,0x7a523a,0,.68,0,.2,.05,.2,24);pole(st,steel,0,.02,0,.18,.03,.18,24)}
     plant(p,3.0,.95,0,.3,ink)
   }else if(kind==='shelf-side'){
     const r=node(p,0,0,0,x<0?pi/2:-pi/2)
     shade(r,0,.03,0,4.6,1.3,.5)
     for(const y of [.05,.62,1.19,1.76])box(r,honey,0,y,0,4,.05,.42)
     for(const xx of [-2,-.67,.67,2])box(r,steel,xx,.9,0,.04,1.8,.44)
     for(const y of [.08,.65,1.22])for(const xx of [-1.9,-.55,.8])books(r,xx,y,0,5,.32)
     plant(r,1.4,1.79,0,.24,ivory)
     plant(p,0,0,x<0?2.9:-2.9,.6,0x605b51)
   }
   pack(p)
 }
 // Phần chung quanh 6 khu: mỗi loại dựng một lần rồi nhân bản lưới đã gộp, không thêm hình học.
 function sofaSet(p,x,z,turn,c,len=2.4){
   const g=node(p,x,0,z,turn)
   box(g,c,0,.24,0,len,.32,.8,.06);box(g,c,0,.54,-.32,len,.46,.2,.06)
   for(const s of [-1,1])box(g,c,s*(len/2-.08),.42,0,.17,.34,.8,.05)
 }
 const annexKinds={
   salon(p){
     box(p,0xb98d66,0,.004,0,6.1,.012,5.1);box(p,0xc7c3ba,0,.012,0,6,.012,5).userData.finish='linen'
     shade(p,0,.03,0,6.6,5.4,.3)
     sofaSet(p,0,-1.6,0,0x6b7a7e);sofaSet(p,-2.2,.4,pi/2,0xa98663,1.1);sofaSet(p,2.2,.4,-pi/2,0xa98663,1.1)
     box(p,0xdeb38e,0,.34,.1,1.5,.05,.8,.02);for(const s of [-1,1])box(p,steel,s*.6,.17,.1,.04,.32,.6)
     plant(p,-2.4,0,-1.9,.6,0x605b51);plant(p,2.4,0,-1.9,.5,ivory)
   },
   garden(p){
     shade(p,0,.03,0,6.2,3.4,.45)
     box(p,0xd9d3c8,0,.26,0,5,.52,1.7,.03).userData.finish='stone';box(p,0x3b3027,0,.5,0,4.86,.05,1.56)
     for(let x=-2.1;x<=2.1;x+=.7)for(const z of [-.42,.42])shrub(p,x,.5,z,.8+rnd()*.3)
     plant(p,-1.3,.2,0,1.15,0x605b51);plant(p,1.35,.2,0,1.3,0x605b51)
     box(p,honey,0,.42,1.35,3.6,.08,.5,.02);for(const s of [-1,1])box(p,steel,s*1.5,.2,1.35,.06,.4,.42)
   },
   cafe(p){
     box(p,0xe4c3a6,0,.004,0,6,.012,5.2);shade(p,0,.03,0,6.4,5.4,.25)
     for(const [x,z] of [[-1.5,-1.1],[1.5,-1.1],[-1.5,1.3],[1.5,1.3]]){
       pole(p,ivory,x,.74,z,.52,.05,.52,28);pole(p,steel,x,.37,z,.04,.72);pole(p,steel,x,.02,z,.26,.03,.26,20)
       for(const s of [-1,1]){pole(p,0x7a523a,x+s*.85,.45,z,.21,.06,.21,20);pole(p,steel,x+s*.85,.22,z,.03,.44)}
     }
     plant(p,0,0,.1,.75,0x605b51)
   },
   waiting(p){
     shade(p,0,.03,0,5.6,3.6,.35)
     for(const s of [-1,1]){
       box(p,0x5d6e73,0,.42,s*.55,4.4,.12,.62,.04);box(p,0x5d6e73,0,.74,s*.2,4.4,.5,.1,.04)
       for(const x of [-1.9,0,1.9])box(p,steel,x,.18,s*.55,.06,.36,.5)
     }
     plant(p,-2.8,0,0,.7,ivory);plant(p,2.8,0,0,.7,ivory)
   },
   reception(p){
     box(p,0xb98d66,0,.004,0,11.1,.012,5.1);box(p,0xbfc4c4,0,.012,0,11,.012,5).userData.finish='linen'
     shade(p,0,.03,-.6,7,2.2,.5)
     box(p,0x916d55,0,.52,-.8,5.4,1.04,.8,.03);for(let x=-2.6;x<2.65;x+=.13)box(p,0x986949,x,.52,-.38,.09,.98,.05)
     box(p,ivory,0,1.07,-.8,5.6,.07,.95,.02)
     plant(p,-2.2,1.1,-.8,.28,ink);books(p,1.5,1.1,-.8,4,.3)
     sofaSet(p,-4.2,1.2,pi/2,0x6b7a7e,1.8);sofaSet(p,4.2,1.2,-pi/2,0x6b7a7e,1.8)
     plant(p,-4.6,0,-1.6,.8,0x605b51);plant(p,4.6,0,-1.6,.8,0x605b51)
   },
   column(p){shade(p,0,.03,0,1.5,1.5,.45);pole(p,ivory,0,1.4,0,.34,2.8,.34,24);pole(p,steel,0,.08,0,.4,.16,.4,24)}
 }
 const annexModels={}
 for(const {kind,x,z,turn} of P.annex){
   if(!annexModels[kind]){const g=new K.Group();annexKinds[kind](g);const m=pack(g);m.castShadow=false;annexModels[kind]=g}
   node(scene,x,0,z,turn*pi/2,annexModels[kind].clone())
 }

 // Bảng tên: ruột gỗ sồi, khung thép, hai mặt nghiêng tựa lưng nhau. Mặt chữ là vải vẽ (CanvasTexture) nhận nắng như đồ gỗ khác.
 const signFaces=[],signSolids={},signArms=[],B=P.BOARD
 function signTexture(lines,len,height,on){
   const px=256,cv=document.createElement('canvas');cv.width=Math.round(len*px);cv.height=Math.round(height*px)
   const c=cv.getContext('2d')
   c.fillStyle=on?'#2563eb':'#edcfac';c.fillRect(0,0,cv.width,cv.height)
   if(!on)for(let y=0;y<cv.height;y+=3){c.fillStyle=rnd()>.5?'#b98d6622':'#fff4e226';c.fillRect(0,y+rnd()*2,cv.width,1+rnd()*2)}
   c.fillStyle=on?'#ffffff':'#1d2930';c.textAlign='center';c.textBaseline='middle'
   let size=B.em*px;const font=()=>{c.font='700 '+size+'px Inter, Arial, sans-serif'};font()
   const widest=Math.max(...lines.map(t=>c.measureText(t).width));if(widest>cv.width-px*.22){size*=(cv.width-px*.22)/widest;font()}
   const step=size*1.12
   lines.forEach((t,i)=>c.fillText(t,cv.width/2,cv.height/2+(i-(lines.length-1)/2)*step+size*.03))
   const map=new K.CanvasTexture(cv);map.colorSpace=K.SRGBColorSpace;map.anisotropy=8
   return {map,em:size/px}
 }
 for(const [zone,arms] of Object.entries(P.signs)){
   const label=Roster.zone(zone).label,lines=zone==='director'?['Phòng','Trưởng phòng']:[label]
   signSolids[zone]=[]
   for(const a of arms){
     const height=lines.length>1?1.28:B.height,g=node(scene,a.x,0,a.z,a.axis==='x'?0:pi/2)
     const off=signTexture(lines,a.len-.12,height-.12,false),on=signTexture(lines,a.len-.12,height-.12,true)
     const slope=height*Math.cos(B.tilt),half=height*Math.sin(B.tilt)/2+.05,mid=a.y+slope/2
     for(const s of [1,-1]){
       const side=node(g,0,0,0,s>0?0:pi),leaf=node(side,0,mid,half);leaf.rotation.x=-B.tilt
       box(leaf,0xdcb88f,0,0,-.02,a.len-.06,height-.06,.05)
       for(const e of [-1,1]){box(leaf,steel,0,e*(height/2-.03),0,a.len,.06,.09);box(leaf,steel,e*(a.len/2-.03),0,0,.06,height,.09)}
       const face=node(leaf,0,0,.012,0,new K.Mesh(new K.PlaneGeometry(a.len-.12,height-.12),new K.MeshStandardMaterial({map:off.map,roughness:.7})))
       face.receiveShadow=true;face.userData.zone=zone
       signFaces.push({zone,face,arm:g,axis:a.axis,off:off.map,on:on.map,em:off.em,w:a.len-.12,h:height-.12})
     }
     for(const e of [-1,1]){
       box(g,steel,e*(a.len/2-.04),mid,0,.05,slope,half*1.1)
       const x=e*(a.len/2-.35)
       if(a.wall)box(g,steel,x,a.y+slope*.86,0,.07,.09,.2)          // kẹp vào vách kính
       else{box(g,steel,x,(a.mount+a.y+.1)/2,0,.07,a.y+.1-a.mount,.07);box(g,steel,x,a.mount+.02,0,.12,.04,.4)}
     }
     box(g,steel,0,a.y+slope+.01,0,a.len,.05,.16)
     if(!a.wall)shade(g,0,a.mount+.035,0,a.len+.4,1.1,.5)
     const solidPart=pack(g);solidPart.userData.zone=zone;signSolids[zone].push(solidPart);signArms.push({arm:g,axis:a.axis})
   }
 }
 // Bàn của từng vai trò, đúng một bàn trong khu của vai đó.
 // Vòng sáng dưới ghế của agent đang chọn.
 const ringCanvas=document.createElement('canvas');ringCanvas.width=ringCanvas.height=256
 const rc=ringCanvas.getContext('2d')
 rc.fillStyle='rgba(37,99,235,.18)';rc.beginPath();rc.arc(128,128,118,0,2*pi);rc.fill()
 rc.strokeStyle='#2563eb';rc.lineWidth=16;rc.beginPath();rc.arc(128,128,108,0,2*pi);rc.stroke()
 const ringMap=new K.CanvasTexture(ringCanvas);ringMap.colorSpace=K.SRGBColorSpace
 const ring=node(scene,0,.05,0,0,new K.Mesh(new K.PlaneGeometry(1.9,1.9),new K.MeshBasicMaterial({map:ringMap,transparent:true,depthWrite:false,depthTest:false})))
 ring.rotation.x=-pi/2;ring.visible=false;ring.renderOrder=10

 const deskIds={explorer:0,ba:1,lead:2,architect:3,'ui-designer':4,coder:5,reviewer:6,qa:7,security:8,writer:9,seo:10}
 const deskNodes={}
 for(const [role,d] of Object.entries(desks))deskNodes[role]=desk(deskIds[role],d.x,d.z)

 // Trưởng phòng biết đi: khớp vai, khuỷu, hông, gối tách riêng.
 const seat=[desks.lead.x+.18,desks.lead.z-.52]
 const walker=node(scene,seat[0],0,seat[1]),body=node(walker,0,0,0)
 const uniform=0x344c65,skin=0xe4b38f,legs=[],arms=[]
 jacket(body,2,uniform,skin)
 const head=face(body,2,skin,0x27221f)
 for(const s of [-1,1]){
   const hip=node(body,.099*s,0,0)
   pole(hip,steel,0,-.212,0,.093,.425,.073)
   const knee=node(hip,0,-.417,0)
   bulb(knee,steel,0,0,0,.075)
   pole(knee,steel,0,-.203,0,.072,.413,.049)
   const foot=node(knee,0,-.418,0)
   box(foot,ink,0,-.027,.056,.123,.111,.239,.046)
   box(foot,0x141c20,0,-.076,.056,.125,.028,.24,.011)
   legs.push({hip,knee,foot,s})
   const arm=node(body,s*.193,.463,.024)
   bulb(arm,uniform,0,0,0,.072,.056,.074)
   contour(arm,uniform,[[-.302,.051,.051],[-.27,.055,.055],[-.243,.058,.059],[-.216,.054,.059],[-.11,.069,.071],[0,.072,.074],[.041,.051,.058],[.058,.006,.006]])
   const elbow=node(arm,0,-.281,0)
   bulb(elbow,uniform,0,0,0,.053)
   pole(elbow,uniform,0,-.12,0,.052,.245,.04)
   pole(elbow,white,0,-.25,0,.039,.024)
   bulb(elbow,skin,0,-.304,0,.04,.066,.039)
   arms.push({arm,elbow,s,hand:node(elbow,0,-.325,0)})
 }
 const parcel=node(scene,0,0,0)
 box(parcel,blue,0,0,0,.312,.214,.026,.011)
 for(const segment of [...legs.flatMap(l=>[l.foot,l.knee,l.hip]),...arms.flatMap(a=>[a.elbow,a.arm]),head,body,parcel]){
   const joints=segment.children.filter(child=>child.userData.tint===undefined)
   for(const joint of joints)joint.removeFromParent()
   pack(segment).castShadow=false
   for(const joint of joints)segment.add(joint)
 }
 sticker(parcel,0,0,.016,.302,.207,(ctx)=>{ctx.fillStyle='#1459eb';ctx.fillRect(0,0,512,351);ctx.fillStyle='white';ctx.font='700 157px Arial';ctx.fillText('T-05',84,231)})
 const floorShadow=node(scene,0,0,0)
 shade(floorShadow,0,.055,0,1.371,.954,.54)

 // Đường đi lấy từ đồ thị điểm mốc đã kiểm không cắt vật cản (OfficePlan.check()).
 const path=P.route('lead:seat','coder')
 const lengths=[0]
 for(let i=1;i<path.length;i++)lengths.push(lengths[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]))
 const distance=lengths.at(-1)
 const UP=840,WALK=Math.round(distance*430),STAY=1600
 const ARRIVE=UP+WALK,LEAVE=ARRIVE+STAY,BACK=LEAVE+WALK,DURATION=BACK+UP
 const drop=[desks.coder.x+.84,.78,desks.coder.z+.15]
 let walkerHead=[seat[0],1.62,seat[1]]
 const clamp=n=>Math.max(0,Math.min(1,n)),ease=n=>clamp(n)**2*(3-2*clamp(n))
 function point(d){
   let i=1
   while(i<path.length-1&&lengths[i]<d)i++
   const r=clamp((d-lengths[i-1])/(lengths[i]-lengths[i-1]))
   return path[i-1].map((x,k)=>x+(path[i][k]-x)*r)
 }
 let lastHeading=0
 const near=(a,ref)=>{while(a-ref>pi)a-=2*pi;while(ref-a>pi)a+=2*pi;return a}
 function move(ms=0){
   const up=ease(ms/UP)*ease((DURATION-ms)/UP),forward=ms<(ARRIVE+LEAVE)/2
   const progress=ms<ARRIVE?clamp((ms-UP)/WALK):ms<LEAVE?1:clamp(1-(ms-LEAVE)/WALK)
   const d=distance*progress,[x,z]=point(d),a=point(d-.26),b=point(d+.26)
   const phase=d*5.08,travel=clamp(d/.28)*clamp((distance-d)/.28)*(ms>UP&&ms<BACK?1:0)
   const reaching=ease((ms-ARRIVE+100)/500)*ease((LEAVE-250-ms)/500)
   const delivered=ease((ms-ARRIVE-450)/425)
   const greeting=ease((ms-ARRIVE+900)/900)*ease((LEAVE+500-ms)/800)
   const motion=forward?Math.atan2(b[0]-a[0],b[1]-a[1]):Math.atan2(a[0]-b[0],a[1]-b[1])
   lastHeading=near(motion,lastHeading)
   const face=near(-pi/2,lastHeading),facing=ease((ms-ARRIVE+350)/450)*ease((LEAVE+150-ms)/400)
   coder.rotation.y=greeting*.84
   coderHead.rotation.y=greeting*.65-.09
   coderHead.rotation.x=.1-.53*greeting
   coderArm.rotation.x=-greeting*.44
   head.rotation.x=.08+.35*greeting
   head.rotation.y=-.09-.39*greeting
   directorChair.position.z=-.52-.533*up
   walker.position.set(x,0,z)
   walker.rotation.y=(lastHeading+(face-lastHeading)*facing)*ease(d/.49)
   floorShadow.position.set(x,0,z)
   body.position.y=.53+.409*up-.041*travel*Math.sin(phase)**2
   body.rotation.x=(1-up)*.109+.106*reaching+.045*travel
   body.rotation.z=.03*travel*Math.sin(phase)
   for(const {hip,knee,foot,s} of legs){
     const swing=Math.sin(phase)*s*travel
     hip.rotation.x=(1-up)*-1.487+up*(.374*swing-.166*travel)
     knee.rotation.x=(1-up)*1.387+up*(.081+.51*travel*Math.max(0,Math.cos(phase)*s))
     hip.rotation.z=s*.09*up*(1-travel)
     foot.rotation.z=-hip.rotation.z
     foot.rotation.x=-knee.rotation.x-hip.rotation.x
   }
   for(const {arm,elbow,s} of arms){
     const hold=s===1?ease((ms-180)/630)*(1-delivered):0
     arm.rotation.x=(1-up)*-.574+up*(-.251*hold+Math.sin(phase)*s*travel*(1-hold)*-.34)-reaching*(s===1?.831:0)
     elbow.rotation.x=(1-up)*-1.018+up*(-.24-1.09*hold)+reaching*(s===1?.48:0)
   }
   parcel.visible=ms>0
   walker.updateMatrixWorld(true)
   arms[1].hand.getWorldPosition(parcel.position)
   parcel.position.y+=.092
   parcel.position.lerp(new K.Vector3(...drop),delivered)
   parcel.rotation.set(-1.57*delivered,(walker.rotation.y+.33)*(1-delivered),0)
   walkerHead=[x,body.position.y+1.0,z]
   return {x,z,head:walkerHead,follow:ease(ms/1900)*ease((DURATION-ms)/1900),close:ease((ms-ARRIVE+1800)/1600)*ease((LEAVE+1800-ms)/1600)}
 }
 move()

 // Camera trực giao từ trên xuống, khớp kiểu "cover" và kẹp trong sàn.
 const AZIMUTH=.3
 let azimuth=AZIMUTH,zoom=1,want=[0,-.6],width=0,height=0,fit=null
 const pitch=()=>width<600?.86:.8
 function place(target,zoomLevel){
   fit=P.fitView({width,height,azimuth,pitch:pitch(),zoom:zoomLevel,target})
   const p=pitch(),X=width/2/fit.scale,Y=height/2/fit.scale,[tx,tz]=fit.target,R=60
   Object.assign(camera,{left:-X,right:X,top:Y,bottom:-Y,zoom:1})
   camera.updateProjectionMatrix()
   camera.position.set(tx+Math.sin(azimuth)*Math.cos(p)*R,Math.sin(p)*R,tz+Math.cos(azimuth)*Math.cos(p)*R)
   camera.lookAt(tx,0,tz)
   camera.updateMatrixWorld()
   const s=Math.sin(azimuth),c=Math.cos(azimuth)
   for(const w of highWalls){const side=w.userData.side;w.visible=side==='north'?c>.1:side==='south'?c<-.1:side==='west'?s>.1:s<-.1}
   // Mỗi khu chỉ hiện cánh bảng có mặt quay về phía camera (cùng cách với tường kính), để tên không lặp hai lần.
   const axis=Math.abs(c)>=Math.abs(s)?'x':'z'
   for(const a of signArms)a.arm.visible=a.axis===axis
   for(const w of lowWalls){const twin=highWalls.find(h=>h.userData.side===w.userData.side);w.visible=!twin.visible}
 }
 let listeners=[],shadowReady=false
 function draw(){
   width=canvas.clientWidth;height=canvas.clientHeight
   if(!width||!height)return
   renderer.setPixelRatio(ratio())
   renderer.setSize(width,height,false)
   place(want,zoom)
   want=fit.target.slice();zoom=fit.zoom
   if(!shadowReady){renderer.shadowMap.needsUpdate=true;shadowReady=true}
   renderer.render(scene,camera)
   listeners.forEach(f=>f())
 }
 function project([x,y,z]){
   const v=new K.Vector3(x,y,z).project(camera)
   return {x:(1+v.x)*width/2,y:(1-v.y)*height/2,inside:v.x>-1&&v.x<1&&v.y>-1&&v.y<1}
 }
 const ray=new K.Raycaster()
 function pick(clientX,clientY){
   const r=canvas.getBoundingClientRect()
   ray.setFromCamera({x:(clientX-r.left)/width*2-1,y:1-(clientY-r.top)/height*2},camera)
   const signHit=ray.intersectObjects(signArms.filter(a=>a.arm.visible).flatMap(a=>a.arm.children).filter(m=>m.userData.zone||m.children.length),true).find(h=>h.object.userData.zone)
   if(signHit)return {zone:signHit.object.userData.zone,sign:true}
   if(ray.intersectObjects([walker],true).length)return {role:'lead',zone:'director'}
   if(ray.intersectObjects([coder],true).length)return {role:'coder',zone:'engineering'}
   const deskHit=ray.intersectObjects(Object.values(targets),false)[0]
   if(deskHit){const id=Object.keys(targets).find(k=>targets[k]===deskHit.object);const role=Object.keys(deskIds).find(k=>deskIds[k]===+id);return {role,zone:Roster.role(role).zone}}
   const floorHit=ray.intersectObjects(Object.values(floors),false)[0]
   return floorHit?{zone:floorHit.object.userData.zone}:null
 }
 // Kéo để di chuyển: đổi độ dời trên màn hình sang mặt sàn rồi kẹp lại.
 function pan(dx,dy){
   if(!fit)return
   const s=Math.sin(azimuth),c=Math.cos(azimuth),sp=Math.sin(pitch())
   want=[want[0]-(dx*c+dy*s/sp)/fit.scale,want[1]-(-dx*s+dy*c/sp)/fit.scale]
   draw()
 }
 new ResizeObserver(()=>{if(width!==canvas.clientWidth||height!==canvas.clientHeight)draw()}).observe(canvas)
 draw()
 return {
   draw,project,pick,pan,duration:DURATION,arrive:ARRIVE,leave:LEAVE,
   // Đầu của người ngồi (hoặc người đang đi) để đặt bong bóng chat.
   headOf(role){if(role==='lead')return walkerHead.slice();const d=desks[role];return [d.x+.18,1.62,d.z-.52]},
   select(role){
     const d=role&&desks[role]
     ring.visible=!!d
     if(d)ring.position.set(d.x+.18,.05,d.z-.52)
     draw()
   },
   // Lăn chuột: giữ nguyên điểm sàn dưới con trỏ, rồi kẹp lại để sàn vẫn phủ kín.
   // Chụm hai ngón: điểm sàn ở giữa hai ngón (fromX, fromY) đi theo tới vị trí mới.
   zoomAt(step,clientX,clientY,fromX=clientX,fromY=clientY){
     if(!fit)return
     const r=canvas.getBoundingClientRect()
     const s=Math.sin(azimuth),c=Math.cos(azimuth),sp=Math.sin(pitch())
     const ground=(x,y,scale)=>{const dx=x-r.left-width/2,dy=y-r.top-height/2;return [(dx*c+dy*s/sp)/scale,(-dx*s+dy*c/sp)/scale]}
     const now=P.fitView({width,height,azimuth,pitch:pitch(),zoom,target:want}).scale // không lấy fit.scale: khi chạy thử, khung hình đang bám người đi
     const before=ground(fromX,fromY,now),g=[want[0]+before[0],want[1]+before[1]]
     const view=P.fitView({width,height,azimuth,pitch:pitch(),zoom:zoom*step,target:want}),next=view.scale
     if(Math.abs(view.zoom-zoom)<1e-6&&fromX===clientX&&fromY===clientY)return
     zoom=view.zoom
     const after=ground(clientX,clientY,next)
     want=[g[0]-after[0],g[1]-after[1]]
     draw()
   },
   // Khu đang chọn: mặt bảng đổi sang xanh, tự sáng (không nhận bóng).
   lightSign(zone){
     for(const s of signFaces){const on=s.zone===zone;s.face.material.map=on?s.on:s.off;s.face.material.emissive.setHex(on?0x2563eb:0);s.face.material.emissiveIntensity=on?.55:0;s.face.material.needsUpdate=true}
     renderer.render(scene,camera)
   },
   // Mặt bảng quay về camera nhiều nhất: khung bao trên màn hình và cỡ chữ thực (px).
   signBox(zone){
     const toCam=new K.Vector3(Math.sin(azimuth)*Math.cos(pitch()),Math.sin(pitch()),Math.cos(azimuth)*Math.cos(pitch()))
     let best=null,facing=-1
     for(const s of signFaces){
       if(s.zone!==zone||!s.arm.visible)continue
       s.face.updateWorldMatrix(true,false)
       const n=new K.Vector3(0,0,1).transformDirection(s.face.matrixWorld),d=n.dot(toCam)
       if(d>facing+1e-3){facing=d;best=s}
     }
     const pts=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{const v=new K.Vector3(a*best.w/2,b*best.h/2,0).applyMatrix4(best.face.matrixWorld);return project([v.x,v.y,v.z])})
     const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y)
     const up=Math.hypot(pts[3].x-pts[0].x,pts[3].y-pts[0].y)/best.h
     return {l:Math.min(...xs),r:Math.max(...xs),t:Math.min(...ys),b:Math.max(...ys),font:best.em*fit.scale,fontTall:best.em*up,facing}
   },
   onDraw(f){listeners.push(f)},
   get scale(){return fit?fit.scale:0},
   rotate(dir){azimuth+=dir*pi/2;shadowReady=false;draw()},
   // Nút +/−: mỗi lần 25%, chung giới hạn với lăn chuột (fitView).
   zoomBy(dir){zoom*=dir>0?1.25:.8;draw()},
   zoomTo(z){zoom=z;draw()},
   get limits(){return {zoom:fit.zoom,min:fit.minZoom,max:fit.maxZoom,scale:fit.scale,base:fit.base}},
   focus(zoneId){
     if(!zoneId){azimuth=AZIMUTH;zoom=1;want=[0,-.6]}
     else{want=zones[zoneId].focus.slice();zoom=width<600?1.25:1.7}
     draw()
   },
   step(ms){
     const m=move(ms),k=m.follow
     // Đặt người đi thấp hơn tâm khung để còn chỗ cho bong bóng phía trên đầu.
     const lift=width<600?2.8:1.2
     const t=[want[0]+(m.x-want[0])*k,want[1]+(m.z-lift-want[1])*k]
     place(t,zoom*(1+k*.45+m.close*.5))
     renderer.render(scene,camera)
     return {...m,screen:project(m.head)}
   },
   rest(){move();draw()}
 }
}
