package main

import (
 "crypto/rand"
 "encoding/hex"
 "errors"
 "strings"
 "time"
)

type SKU struct {
 ID string `json:"id"`
 SKUCode string `json:"skuCode"`
 CatalogLink string `json:"catalogLink,omitempty"`
 ProductID string `json:"productId"`
 Archived bool `json:"archived"`
 Image string `json:"image,omitempty"`
 ProductImage string `json:"productImage,omitempty"`
 Code string `json:"code"`
 Name string `json:"name"`
 Category string `json:"category"`
 Spec string `json:"spec"`
 Unit string `json:"unit"`
 Barcode string `json:"barcode"`
 Threshold int `json:"threshold"`
}
type Event struct {
 ActorAccountID string `json:"actorAccountId,omitempty"`
 ID string `json:"id"`
 Kind string `json:"kind"`
 SKU string `json:"sku"`
 Note string `json:"note"`
 Sale string `json:"sale"`
 Qty int `json:"qty"`
 Before int `json:"before"`
 DamagedBefore *int `json:"damagedBefore,omitempty"`
 DamagedAfter *int `json:"damagedAfter,omitempty"`
 After int `json:"after"`
 Returned int `json:"returned"`
 Time time.Time `json:"time"`
}
type Warehouse struct {
 ID string `json:"id"`
 Name string `json:"name"`
 Type string `json:"type"`
 ProductBasics map[string]SKU `json:"productBasics"`
 SKUs map[string]SKU `json:"skus"`
 Stock map[string]int `json:"stock"`
 Damaged map[string]int `json:"damaged"`
 Events []Event `json:"events"`
}
type State struct {
 Warehouses []Warehouse `json:"warehouses"`
 Products []SKU `json:"products"`
 Categories []Category `json:"categories"`
 Units []string `json:"units"`
}
type Command struct {
 ActorAccountID string `json:"-"`
 ID string `json:"id" binding:"required,max=80"`
 Kind string `json:"kind" binding:"required"`
 Warehouse string `json:"warehouse"`
 Product SKU `json:"product"`
 Catalog CatalogEdit `json:"catalog"`
 Parent string `json:"parent"`
 Name string `json:"name"`
 Type string `json:"type"`
 SKU string `json:"sku"`
 Sale string `json:"sale"`
 Note string `json:"note"`
 Qty int `json:"qty"`
 Damaged bool `json:"damaged"`
 DamagedQty *int
 ExpectedDamaged *int
 Expected *int `json:"expected"`
}

func token() string {
 var data [32]byte
 if _, err := rand.Read(data[:]); err != nil { panic(err) }
 return hex.EncodeToString(data[:])
}

func apply(state *State, command Command) error {
 state.initCatalog()
 if command.Kind == "category" || command.Kind == "unit" { return state.addOption(command) }
 invalid := func(message string) error { return errors.New(message) }
 if command.Kind == "warehouse" {
  name := strings.TrimSpace(command.Name)
  if name == "" || len([]rune(name)) > 60 { return invalid("请输入有效仓库名称") }
  switch command.Type {
  case "门店仓", "后备仓", "中心仓", "其他":
  default: return invalid("请选择仓库类型")
  }
  for _, w := range state.Warehouses { if w.Name == name { return invalid("仓库名称已存在") } }
  state.Warehouses = append(state.Warehouses, Warehouse{ID:token(), Name:name, Type:command.Type, SKUs:map[string]SKU{}, Stock:map[string]int{}, Damaged:map[string]int{}, Events:[]Event{}})
  return nil
 }
 var warehouse *Warehouse
 for i := range state.Warehouses { if state.Warehouses[i].ID == command.Warehouse { warehouse = &state.Warehouses[i]; break } }
 if warehouse == nil { return invalid("仓库不存在") }
 if command.Kind == "catalog" { return state.editCatalog(warehouse, command.Catalog) }
 var selected *SKU
 for i := range state.Products { if state.Products[i].ID == command.SKU { selected = &state.Products[i]; break } }
 if existing, ok := warehouse.SKUs[command.SKU]; ok && command.Kind!="attach" { selected=&existing }
 if selected == nil { return invalid("商品规格不存在") }
 if selected.Archived && (command.Kind == "attach" || command.Kind == "receipt") { return invalid("该规格已移除") }
 before, attached := warehouse.Stock[command.SKU]
 if command.Kind == "attach" {
  if _, exists := warehouseSpec(warehouse,*selected); !exists {
   if err:=syncWarehouse(warehouse,[]SKU{*selected},false,true); err!=nil { return err }
  }
  if err:=validateWarehouseCodes(warehouse); err!=nil { return err }
  return nil
 }
 if !attached { return invalid("商品尚未加入该仓库") }
 damagedBefore := warehouse.Damaged[command.SKU]
 damagedAfter := damagedBefore
 damagedQty := 0
 if command.DamagedQty != nil {
  damagedQty = *command.DamagedQty
  if damagedQty < 0 || damagedQty > 100000000 || (command.Kind != "receipt" && command.Kind != "count") { return invalid("残次数量无效") }
 }
 if command.Qty < 0 || command.Qty > 100000000 || (command.Kind != "count" && command.Qty == 0 && damagedQty == 0) { return invalid("数量无效") }
 after := before
 switch command.Kind {
 case "receipt":
  after += command.Qty
  damagedAfter += damagedQty
 case "recovery":
  command.Note = strings.TrimSpace(command.Note)
  if command.Note=="" || len([]rune(command.Note))>120 { return invalid("请填写复检或处理说明，最多 120 字") }
  if command.Qty>damagedBefore { return invalid("转为可售的数量超过当前残次库存") }
  damagedAfter -= command.Qty
  after += command.Qty
 case "sale": after -= command.Qty
 case "count":
  if command.Expected == nil || *command.Expected != before { return invalid("账面库存已变化，请核对后重试") }
  after = command.Qty
  if command.DamagedQty != nil {
   if command.ExpectedDamaged == nil || *command.ExpectedDamaged != damagedBefore { return invalid("账面残次数量已变化，请核对后重试") }
   damagedAfter = damagedQty
  }
 case "return":
  var sale *Event
  for i := range warehouse.Events { if warehouse.Events[i].ID == command.Sale { sale = &warehouse.Events[i]; break } }
  if sale == nil || sale.Kind != "sale" || sale.SKU != command.SKU || sale.Qty-sale.Returned < command.Qty { return invalid("销售记录无效或超过可退数量") }
  sale.Returned += command.Qty
  if command.Damaged { damagedAfter += command.Qty; command.Kind = "damaged_return" } else { after += command.Qty }
 default: return invalid("操作无效")
 }
 if after < 0 || after > 100000000 || damagedAfter > 100000000 { return invalid("库存余额超出范围") }
 warehouse.Stock[command.SKU] = after
 event := Event{ActorAccountID:command.ActorAccountID, ID:token(), Kind:command.Kind, SKU:command.SKU, Qty:command.Qty, Before:before, After:after, Sale:command.Sale, Note:command.Note, Time:time.Now().UTC()}
 if command.DamagedQty != nil || command.Kind == "damaged_return" || command.Kind == "recovery" {
  if warehouse.Damaged == nil { warehouse.Damaged = map[string]int{} }
  warehouse.Damaged[command.SKU] = damagedAfter
  event.DamagedBefore, event.DamagedAfter = &damagedBefore, &damagedAfter
 }
 warehouse.Events = append(warehouse.Events,event)
 return nil
}

