"use client";

import { ChevronDown } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

import { useSiteName } from "@/lib/siteName";

// The top bar: sidebar toggle, where you are, which site you are looking at, who
// you are. The site comes from the server's /manifest: the starter's static list named
// sites (and a "Westfield Mall" label) that no recording knows about.

export function Navbar({ title = "Wall" }: { title?: string }) {
  const site = useSiteName((s) => s.site);
  const sites = site ? [{ id: site, label: site }] : [];
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
      <h1 className="text-sm font-medium">{title}</h1>
      <div className="ml-auto flex items-center gap-2">
        <Select key={site ?? "none"} defaultValue={site} items={Object.fromEntries(sites.map((s) => [s.id, s.label]))} disabled={!site}>
          <SelectTrigger size="sm" className="w-52" aria-label="site">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sites.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="gap-2 px-2" />}>
            <Avatar className="size-6">
              <AvatarFallback className="text-[10px]">OP</AvatarFallback>
            </Avatar>
            <span className="hidden sm:inline">Operator</span>
            <ChevronDown className="size-4 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={24} className="w-48">
            <DropdownMenuLabel>Site operator</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem>Profile</DropdownMenuItem>
            <DropdownMenuItem>Preferences</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
