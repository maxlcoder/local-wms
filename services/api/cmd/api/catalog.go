package main

import (
 "encoding/base64"
 "errors"
 "net/http"
 "slices"
 "strings"
)

type Category struct {
 Name string `json:"name"`
 Parent string `json:"parent"`
}

type CatalogEdit struct {
 Original string `json:"original"`
 Code string `json:"code"`
 Name string `json:"name"`
 Category string `json:"category"`
 Image string `json:"image"`
 SKUs []SKU `json:"skus"`
 Previous []string `json:"previous"`
}

func (s *State) initCatalog() {
 // Older snapshots use the first active SKU as a stable initial product ID.
 ids := map[string]string{}
 for i := range s.Products {
  p := &s.Products[i]
  if p.Archived { continue }
  if p.ProductID == "" {
   if ids[p.Code] == "" { ids[p.Code] = p.ID }
   p.ProductID = ids[p.Code]
  }
  ids[p.Code] = p.ProductID
 }
 s.initWarehouseSKUs()
 if s.Units == nil { s.Units = []string{"件","顶","对","条","套"} }
 if s.Categories != nil { return }
 s.Categories = []Category{
  {"服装",""}, {"上衣","服装"}, {"T 恤","上衣"}, {"衬衫","上衣"}, {"卫衣","上衣"}, {"针织衫","上衣"},
  {"裤子","服装"}, {"短裤","裤子"}, {"长裤","裤子"}, {"牛仔裤","裤子"}, {"休闲裤","裤子"},
  {"裙装","服装"}, {"半身裙","裙装"}, {"连衣裙","裙装"}, {"外套","服装"}, {"夹克","外套"}, {"大衣","外套"},
  {"配件",""}, {"帽子","配件"}, {"首饰","配件"}, {"其他",""},
 }
}

func (s *State) hasCategory(name string) bool {
 return slices.ContainsFunc(s.Categories, func(category Category) bool { return category.Name == name })
}

func (s *State) addOption(command Command) error {
 name := strings.TrimSpace(command.Name)
 if name == "" || len([]rune(name)) > 40 { return errors.New("请输入有效名称") }
 if command.Kind == "unit" {
  if slices.Contains(s.Units,name) { return errors.New("该单位已存在") }
  s.Units = append(s.Units,name)
  return nil
 }
 if s.hasCategory(name) { return errors.New("该品类已存在") }
 if command.Parent != "" && !s.hasCategory(command.Parent) { return errors.New("父品类不存在") }
 s.Categories = append(s.Categories, Category{name,command.Parent})
 return nil
}

func validImage(image string) bool {
 if image == "" { return true }
 header, encoded, found := strings.Cut(image,",")
 if !found || len(encoded) > 450000 { return false }
 switch header {
 case "data:image/jpeg;base64", "data:image/png;base64", "data:image/webp;base64":
 default: return false
 }
 data, err := base64.StdEncoding.DecodeString(encoded)
 return err == nil && http.DetectContentType(data) == strings.TrimSuffix(strings.TrimPrefix(header,"data:"),";base64")
}

func (s *State) editCatalog(warehouse *Warehouse, edit CatalogEdit) error {
 edit.Code, edit.Name = strings.TrimSpace(edit.Code), strings.TrimSpace(edit.Name)
 if edit.Code == "" || edit.Name == "" || len(edit.Code)>240 || len(edit.Name)>240 || !s.hasCategory(edit.Category) || !validImage(edit.Image) || (len(edit.SKUs)==0 && edit.Original=="") || len(edit.SKUs)>24 {
  return errors.New("请填写有效的商品资料和规格（最多 24 条）")
 }
 productID := token()
 existing := map[string]SKU{}
 for _, p := range s.Products {
  if p.Code == edit.Original && edit.Original != "" && !p.Archived { productID = p.ProductID; existing[p.ID] = p; continue }
  if p.Code == edit.Code && !p.Archived { return errors.New("款号已存在") }
 }
 if edit.Original != "" && (len(existing)==0 || len(existing)!=len(edit.Previous)) { return errors.New("商品规格已变化，请刷新后重试") }
 seen := map[string]bool{}
 for _, id := range edit.Previous { if _, ok := existing[id]; !ok || seen[id] { return errors.New("商品规格已变化，请刷新后重试") }; seen[id] = true }
 codes := map[string]bool{}
 specs, barcodes, ids := map[string]bool{}, map[string]bool{}, map[string]bool{}
 for i := range edit.SKUs {
  p := &edit.SKUs[i]
  p.Spec, p.Barcode = strings.TrimSpace(p.Spec), strings.TrimSpace(p.Barcode)
  if p.Spec == "" { p.Spec = "默认规格" }
  if !slices.Contains(s.Units,p.Unit) || p.Threshold<0 || p.Threshold>100000000 || len(p.Spec)>240 || len(p.Barcode)>80 || !validImage(p.Image) { return errors.New("规格、单位、图片或阈值无效") }
  p.SKUCode = strings.TrimSpace(p.SKUCode)
  code := strings.ToLower(p.SKUCode)
  if len(p.SKUCode)>80 || (code!="" && codes[code]) { return errors.New("SKU 编码重复或过长") }
  codes[code]=true
  spec := strings.ToLower(p.Spec)
  if specs[spec] || (p.Barcode!="" && barcodes[p.Barcode]) { return errors.New("规格或条码重复") }
  specs[spec], barcodes[p.Barcode] = true, true
  if p.ID != "" {
   old, ok := existing[p.ID]
   if !ok || ids[p.ID] { return errors.New("规格无效或重复") }
   if old.Unit != p.Unit {
    for _, w := range s.Warehouses {
     if w.Stock[p.ID]!=0 || w.Damaged[p.ID]!=0 || slices.ContainsFunc(w.Events,func(e Event) bool { return e.SKU==p.ID }) { return errors.New("已有库存或流水的规格请保留原单位") }
    }
   }
   ids[p.ID] = true
  }
 }
 for _, p := range s.Products {
  if _, ok := existing[p.ID]; !ok && !p.Archived && p.SKUCode!="" && codes[strings.ToLower(p.SKUCode)] { return errors.New("SKU 编码已被其他商品使用") }
  if p.Barcode == "" || !barcodes[p.Barcode] || p.Archived { continue }
  if _, ok := existing[p.ID]; !ok { return errors.New("条码已被其他商品使用") }
 }
 var kept []SKU
 for _, p := range s.Products {
  if _, ok := existing[p.ID]; ok {
   if ids[p.ID] { continue }
   p.Archived = true
  }
  kept = append(kept,p)
 }
 for _, p := range edit.SKUs {
  fresh := p.ID == ""
  if fresh { p.ID = token() }
  p.ProductID = productID
  p.Code,p.Name,p.Category,p.ProductImage,p.Archived = edit.Code,edit.Name,edit.Category,edit.Image,false
  if fresh && warehouse!=nil {
   if err:=syncWarehouse(warehouse,[]SKU{p},false,true); err!=nil { return err }
  }
  kept = append(kept,p)
 }
 if warehouse!=nil { if err:=validateWarehouseCodes(warehouse); err!=nil { return err } }
 s.Products = kept
 return nil
}
