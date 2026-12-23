package main

import (
 "errors"
 "strings"
 "slices"

 "github.com/gin-gonic/gin"
)

func (s *State) initWarehouseSKUs() {
 for i := range s.Warehouses {
  w := &s.Warehouses[i]
  if w.SKUs == nil {
   w.SKUs = map[string]SKU{}
   for _, p := range s.Products {
    if _, added := w.Stock[p.ID]; added { w.SKUs[p.ID] = p }
   }
  }
  if w.ProductBasics == nil {
   w.ProductBasics=map[string]SKU{}
   for _, p:=range w.SKUs { w.ProductBasics[p.ProductID]=p }
  }
 }
}

func copyBasics(target *SKU, source SKU) {
 target.Code, target.Name, target.Category, target.ProductImage = source.Code, source.Name, source.Category, source.ProductImage
}

func warehouseSpec(w *Warehouse, source SKU) (SKU, bool) {
 if p, ok := w.SKUs[source.ID]; ok { return p, true }
 for _, p := range w.SKUs {
  if p.ProductID == source.ProductID && (p.CatalogLink==source.ID || strings.EqualFold(p.Spec, source.Spec)) { return p, true }
 }
 return SKU{}, false
}

func setWarehouseBasics(w *Warehouse, base SKU) error {
 for id, product := range w.ProductBasics {
  if id != base.ProductID && strings.TrimSpace(product.Code) == strings.TrimSpace(base.Code) {
   return errors.New("该仓库已有相同款号")
  }
 }
 w.ProductBasics[base.ProductID] = base
 for id, sku := range w.SKUs {
  if sku.ProductID == base.ProductID {
   copyBasics(&sku, base)
   w.SKUs[id] = sku
  }
 }
 return nil
}

func syncWarehouse(w *Warehouse, group []SKU, basic, specs bool) error {
 base := group[0]
 if w.ProductBasics==nil { w.ProductBasics=map[string]SKU{} }
 if basic {
  if err:=setWarehouseBasics(w,base); err!=nil { return err }
 } else if saved, ok := w.ProductBasics[base.ProductID]; ok {
  base=saved
 } else if specs {
  if err:=setWarehouseBasics(w,base); err!=nil { return err }
 }
 if !specs { return nil }
 for _, source := range group {
  target, exists := warehouseSpec(w,source)
  if !exists {
   target = source
   copyBasics(&target,base)
   w.Stock[target.ID] = 0
  } else {
   target.Spec, target.Barcode, target.Image, target.Threshold, target.SKUCode = source.Spec, source.Barcode, source.Image, source.Threshold, source.SKUCode
   if w.Stock[target.ID]==0 && w.Damaged[target.ID]==0 {
    used := false
    for _, event := range w.Events { if event.SKU==target.ID { used=true; break } }
    if !used { target.Unit = source.Unit }
   }
  }
  w.SKUs[target.ID] = target
 }
 return nil
}

func writeSync(c *gin.Context, state *State) bool {
 var w *Warehouse
 for i := range state.Warehouses { if state.Warehouses[i].ID==c.Param("id") { w=&state.Warehouses[i]; break } }
 if w==nil { return missing(c) }
 var group []SKU
 for _, p := range products(*state) { if p.ID==c.Param("product") { group=p.SKUs; break } }
 path:=resourcePath(c)
 if len(group)==0 && (path=="/api/warehouses/:id/products/:product/imports" || path=="/api/warehouses/:id/products/:product/exports") { return missing(c) }
 var err error
 switch path {
 case "/api/warehouses/:id/products/:product":
  base, exists := w.ProductBasics[c.Param("product")]
  if !exists { return missing(c) }
  var input struct { Code, Name, Category, ProductImage string }
  if !bindResource(c,&input) { return false }
  input.Code, input.Name = strings.TrimSpace(input.Code), strings.TrimSpace(input.Name)
  if input.Code=="" || input.Name=="" || len(input.Code)>240 || len(input.Name)>240 ||
   (input.Category!=base.Category && !state.hasCategory(input.Category)) || !validImage(input.ProductImage) {
   err=errors.New("请输入有效的款号、品名、品类和图片")
   break
  }
  base.Code,base.Name,base.Category,base.ProductImage=input.Code,input.Name,input.Category,input.ProductImage
  err=setWarehouseBasics(w,base)

 case "/api/warehouses/:id/products/:product/imports":
  var input struct { Basic, Specs bool }
  if !bindResource(c,&input) { return false }
  if input.Basic || input.Specs { err=syncWarehouse(w,group,input.Basic,input.Specs) } else { err=errors.New("请选择同步内容") }
 case "/api/warehouses/:id/products/:product/skus","/api/warehouses/:id/products/:product/skus/:sku":
  var body struct { Spec, Unit, SKUCode, Barcode string }
  if !bindResource(c,&body) { return false }
  productID:=c.Param("product")
  base, exists:=w.ProductBasics[productID]
  if !exists || productID=="" { return missing(c) }
  skuID:=c.Param("sku")
  current:=SKU{ID:token(),ProductID:productID}
  if skuID!="" {
   current,exists=w.SKUs[skuID]
   if !exists || current.ProductID!=productID { return missing(c) }
  }
  spec, code, barcode:=strings.TrimSpace(body.Spec),strings.TrimSpace(body.SKUCode),strings.TrimSpace(body.Barcode)
  if spec=="" || len(spec)>240 || len(code)>80 || len(barcode)>80 || !slices.Contains(state.Units,body.Unit) {
   err=errors.New("请输入有效规格、SKU 编码、条码和单位")
   break
  }
  for id, p:=range w.SKUs {
   if id!=skuID && p.ProductID==productID && strings.EqualFold(p.Spec,spec) { err=errors.New("仓库已有该规格"); break }
  }
  if err!=nil { break }
  if skuID!="" && current.Unit!=body.Unit && (w.Stock[skuID]!=0 || w.Damaged[skuID]!=0 ||
   slices.ContainsFunc(w.Events,func(event Event) bool { return event.SKU==skuID })) {
   err=errors.New("已有库存或流水的规格请保留原单位")
   break
  }
  current.Spec,current.Unit,current.SKUCode,current.Barcode=spec,body.Unit,code,barcode
  if skuID=="" { copyBasics(&current,base); w.Stock[current.ID]=0 }
  w.SKUs[current.ID]=current
 case "/api/warehouses/:id/products/:product/exports":
  base:=group[0]
  edit:=CatalogEdit{Original:base.Code,Code:base.Code,Name:base.Name,Category:base.Category,Image:base.ProductImage,SKUs:group}
  known:=map[string]bool{}
  for _, p:=range group { edit.Previous=append(edit.Previous,p.ID); known[p.ID]=true; known[strings.ToLower(p.Spec)]=true }
  for _, p:=range w.SKUs {
   if p.ProductID!=base.ProductID || known[p.ID] || (p.CatalogLink!="" && known[p.CatalogLink]) || known[strings.ToLower(p.Spec)] { continue }
   p.ID=""
   edit.SKUs=append(edit.SKUs,p)
   known[strings.ToLower(p.Spec)]=true
  }
  if len(edit.SKUs)>len(group) {
   err=state.editCatalog(nil,edit)
   if err==nil {
    for id, local:=range w.SKUs {
     if local.ProductID!=base.ProductID || known[id] { continue }
     for _, exported:=range state.Products {
      if !exported.Archived && exported.ProductID==local.ProductID && strings.EqualFold(exported.Spec,local.Spec) {
       local.CatalogLink=exported.ID
       w.SKUs[id]=local
       break
      }
     }
    }
   }
  }
 }
 if err==nil { err=validateWarehouseCodes(w) }
 if err!=nil { c.JSON(400,gin.H{"error":err.Error()}); return false }
 return true
}


func validateWarehouseCodes(w *Warehouse) error {
 codes:=map[string]bool{}
 for _, sku:=range w.SKUs {
  code:=strings.ToLower(sku.SKUCode)
  if code=="" { continue }
  if codes[code] { return errors.New("该仓库已有相同 SKU 编码") }
  codes[code]=true
 }
 return nil
}
